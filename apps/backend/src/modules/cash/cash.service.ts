import { Injectable } from '@nestjs/common';
import {
  CashMovementType,
  type CashMovementDto,
  type CashSessionDto,
  type CashSessionSummaryDto,
  CashSessionStatus,
  ErrorCode,
  type ExpenseDto,
  OrderStatus,
  type Paginated,
  PaymentMethod,
  PaymentStatus,
  SocketEvent,
} from '@karbon/types';
import { ACTIVE_ORDER_STATUSES } from '@karbon/utils';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user.js';
import { conflict, notFound } from '../../common/errors/domain-error.js';
import { markIdempotentWrite } from '../../common/idempotency/idempotency-context.js';
import { dateRange, pageArgs, paginated } from '../../common/http/pagination.js';
import { decimalToMinor, minorToDecimal } from '../../common/money.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { Db, Tx } from '../../prisma/prisma.types.js';
import { AuditService } from '../audit/audit.service.js';
import { DomainEventsService } from '../realtime/domain-events.service.js';
import { EVENT_ROOMS, EventsService } from '../realtime/events.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type {
  CloseCashSessionDto,
  CreateCashMovementDto,
  CreateExpenseDto,
  ExpenseQueryDto,
  OpenCashSessionDto,
} from './cash.dto.js';
import {
  SESSION_INCLUDE,
  toCashMovementDto,
  toCashSessionDto,
  toExpenseDto,
} from './cash.mapper.js';

const ZERO = new Prisma.Decimal(0);

@Injectable()
export class CashService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly events: EventsService,
    private readonly domainEvents: DomainEventsService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Caja abierta con bloqueo compartido (`FOR SHARE`) hasta que termine la transacción. Varios
   * cobros conviven, pero el cierre (`FOR UPDATE`) espera a que confirmen y los cuenta en el
   * arqueo; si el cierre llegó primero, al liberarse la fila ya no está abierta y se rechaza.
   * Sin este bloqueo un pago podía quedar ligado a una caja ya cerrada y fuera de su arqueo.
   * Debe llamarse dentro de una transacción interactiva.
   */
  async requireOpenSession(tx: Tx): Promise<{ id: string }> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM cash_sessions
       WHERE status = ${CashSessionStatus.OPEN}::cash_session_status
       FOR SHARE`;
    const session = rows[0];
    if (!session) throw conflict(ErrorCode.CASH_SESSION_REQUIRED, 'Abre la caja antes de cobrar');
    return session;
  }

  /** Bloqueo compartido de una caja concreta; falla si ya no está abierta. */
  async lockOpenSession(tx: Tx, sessionId: string, message: string): Promise<void> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM cash_sessions
       WHERE id = ${sessionId}::uuid
         AND status = ${CashSessionStatus.OPEN}::cash_session_status
       FOR SHARE`;
    if (rows.length === 0) throw conflict(ErrorCode.CONFLICT, message);
  }

  async current(): Promise<CashSessionSummaryDto | null> {
    const session = await this.prisma.cashSession.findFirst({
      where: { status: CashSessionStatus.OPEN },
    });
    return session ? this.summary(session.id) : null;
  }

  async open(dto: OpenCashSessionDto, user: AuthenticatedUser): Promise<CashSessionSummaryDto> {
    const currency = await this.settings.currency();
    try {
      const session = await this.prisma.cashSession.create({
        data: {
          openedById: user.id,
          openingAmount: minorToDecimal(dto.openingAmount, currency),
          notes: dto.notes ?? null,
        },
      });
      await this.audit.log({
        userId: user.id,
        action: 'cash.open',
        entity: 'cash_session',
        entityId: session.id,
        metadata: { openingAmount: dto.openingAmount },
      });
      return await this.summary(session.id);
    } catch (error) {
      // El índice parcial único garantiza una sola caja abierta incluso con dos clics simultáneos.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw conflict(ErrorCode.CASH_SESSION_ALREADY_OPEN, 'Ya hay una caja abierta');
      }
      throw error;
    }
  }

  async summary(sessionId: string, db: Db = this.prisma): Promise<CashSessionSummaryDto> {
    const currency = await this.settings.currency();
    const session = await db.cashSession.findUnique({
      where: { id: sessionId },
      include: SESSION_INCLUDE,
    });
    if (!session) throw notFound('La sesión de caja');
    const totals = await this.computeTotals(db, sessionId);
    const openOrders = await db.order.count({
      where: { status: { in: [...ACTIVE_ORDER_STATUSES] } },
    });
    const minor = (value: Prisma.Decimal): number => decimalToMinor(value, currency);
    return {
      session: toCashSessionDto(session, currency),
      salesTotal: minor(totals.salesTotal),
      ordersPaid: totals.ordersPaid,
      byMethod: totals.byMethod.map((row) => ({
        method: row.method,
        amount: minor(row.amount),
        count: row.count,
      })),
      cashSales: minor(totals.cashSales),
      incomes: minor(totals.incomes),
      withdrawals: minor(totals.withdrawals),
      cashExpenses: minor(totals.cashExpenses),
      expectedCash: minor(session.expectedCash ?? totals.expectedCash(session.openingAmount)),
      openOrders,
    };
  }

  async close(
    sessionId: string,
    dto: CloseCashSessionDto,
    user: AuthenticatedUser,
  ): Promise<CashSessionSummaryDto> {
    const currency = await this.settings.currency();
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM cash_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`;
      const session = await tx.cashSession.findUnique({ where: { id: sessionId } });
      if (!session) throw notFound('La sesión de caja');
      if (session.status !== CashSessionStatus.OPEN) {
        throw conflict(ErrorCode.INVALID_STATUS_TRANSITION, 'La caja ya está cerrada');
      }
      const totals = await this.computeTotals(tx, sessionId);
      const expected = totals.expectedCash(session.openingAmount);
      const counted = minorToDecimal(dto.countedCash, currency);
      await tx.cashSession.update({
        where: { id: sessionId },
        data: {
          status: CashSessionStatus.CLOSED,
          closedAt: new Date(),
          closedById: user.id,
          expectedCash: expected,
          countedCash: counted,
          difference: counted.sub(expected),
          notes: dto.notes ?? session.notes,
        },
      });
      await this.audit.log(
        {
          userId: user.id,
          action: 'cash.close',
          entity: 'cash_session',
          entityId: sessionId,
          metadata: { expected: decimalToMinor(expected, currency), counted: dto.countedCash },
        },
        tx,
      );
    });
    const result = await this.summary(sessionId);
    this.events.publish(
      SocketEvent.CASH_CLOSED,
      { session: result.session },
      EVENT_ROOMS.cashClosed,
    );
    this.domainEvents.emit('cash.closed', { sessionId });
    return result;
  }

  async listSessions(query: {
    page: number;
    pageSize: number;
  }): Promise<Paginated<CashSessionDto>> {
    const currency = await this.settings.currency();
    const [sessions, total] = await this.prisma.$transaction([
      this.prisma.cashSession.findMany({
        include: SESSION_INCLUDE,
        orderBy: { openedAt: 'desc' },
        ...pageArgs(query),
      }),
      this.prisma.cashSession.count(),
    ]);
    return paginated(
      sessions.map((session) => toCashSessionDto(session, currency)),
      total,
      query,
    );
  }

  async addMovement(dto: CreateCashMovementDto, user: AuthenticatedUser): Promise<CashMovementDto> {
    const currency = await this.settings.currency();
    const movement = await this.prisma.$transaction(async (tx) => {
      // Atómico con la operación: si confirma, la clave idempotente queda confirmada (KRB-06).
      await markIdempotentWrite(tx);
      const session = await this.requireOpenSession(tx);
      const created = await tx.cashMovement.create({
        data: {
          cashSessionId: session.id,
          userId: user.id,
          type: dto.type,
          amount: minorToDecimal(dto.amount, currency),
          description: dto.description,
        },
      });
      await this.audit.log(
        {
          userId: user.id,
          action: `cash.${dto.type.toLowerCase()}`,
          entity: 'cash_session',
          entityId: session.id,
          metadata: { amount: dto.amount, description: dto.description },
        },
        tx,
      );
      return created;
    });
    return toCashMovementDto(movement, currency);
  }

  async listMovements(sessionId: string): Promise<CashMovementDto[]> {
    const currency = await this.settings.currency();
    const movements = await this.prisma.cashMovement.findMany({
      where: { cashSessionId: sessionId },
      orderBy: { createdAt: 'asc' },
    });
    return movements.map((movement) => toCashMovementDto(movement, currency));
  }

  // ─── Gastos ─────────────────────────────────────────────────────────────────

  async createExpense(dto: CreateExpenseDto, user: AuthenticatedUser): Promise<ExpenseDto> {
    const currency = await this.settings.currency();
    const fromDrawer = dto.paidFromCash === true && dto.paymentMethod === PaymentMethod.CASH;
    const expense = await this.prisma.$transaction(async (tx) => {
      // Atómico con la operación: si confirma, la clave idempotente queda confirmada (KRB-06).
      await markIdempotentWrite(tx);
      // Sale del cajón: se liga a la caja abierta con el mismo bloqueo que un cobro.
      const session = fromDrawer ? await this.requireOpenSession(tx) : null;
      return tx.expense.create({
        data: {
          category: dto.category.trim(),
          description: dto.description.trim(),
          amount: minorToDecimal(dto.amount, currency),
          paymentMethod: dto.paymentMethod,
          supplierId: dto.supplierId ?? null,
          cashSessionId: session?.id ?? null,
          userId: user.id,
          reference: dto.reference ?? null,
          incurredAt: dto.incurredAt ? new Date(dto.incurredAt) : new Date(),
        },
      });
    });
    return toExpenseDto(expense, currency);
  }

  async listExpenses(query: ExpenseQueryDto): Promise<Paginated<ExpenseDto>> {
    const currency = await this.settings.currency();
    const where: Prisma.ExpenseWhereInput = {
      ...(query.cashSessionId ? { cashSessionId: query.cashSessionId } : {}),
      ...dateRange('incurredAt', query),
    };
    const [expenses, total] = await this.prisma.$transaction([
      this.prisma.expense.findMany({ where, orderBy: { incurredAt: 'desc' }, ...pageArgs(query) }),
      this.prisma.expense.count({ where }),
    ]);
    return paginated(
      expenses.map((expense) => toExpenseDto(expense, currency)),
      total,
      query,
    );
  }

  async deleteExpense(id: string, user: AuthenticatedUser): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const expense = await tx.expense.findUnique({ where: { id } });
      if (!expense) throw notFound('El gasto');
      // Un gasto de una caja que se está cerrando no se borra a mitad del arqueo.
      if (expense.cashSessionId) {
        await this.lockOpenSession(
          tx,
          expense.cashSessionId,
          'El gasto pertenece a una caja cerrada',
        );
      }
      await tx.expense.delete({ where: { id } });
      await this.audit.log(
        { userId: user.id, action: 'expense.delete', entity: 'expense', entityId: id },
        tx,
      );
    });
  }

  /** Consultas secuenciales: dentro de una transacción comparten una sola conexión. */
  private async computeTotals(db: Db, sessionId: string) {
    const byMethod = await db.payment.groupBy({
      by: ['method'],
      where: { cashSessionId: sessionId, status: PaymentStatus.COMPLETED },
      _sum: { amount: true },
      _count: { _all: true },
    });
    const movements = await db.cashMovement.groupBy({
      by: ['type'],
      where: { cashSessionId: sessionId },
      _sum: { amount: true },
    });
    const cashExpenses = await db.expense.aggregate({
      where: { cashSessionId: sessionId, paymentMethod: PaymentMethod.CASH },
      _sum: { amount: true },
    });
    const ordersPaid = await db.order.count({
      where: { cashSessionId: sessionId, status: OrderStatus.PAID },
    });
    const methods = byMethod.map((row) => ({
      method: row.method,
      amount: row._sum.amount ?? ZERO,
      count: row._count._all,
    }));
    const movementSum = (type: CashMovementType): Prisma.Decimal =>
      movements.find((row) => row.type === type)?._sum.amount ?? ZERO;
    const cashSales = methods.find((row) => row.method === PaymentMethod.CASH)?.amount ?? ZERO;
    const incomes = movementSum(CashMovementType.INCOME);
    const withdrawals = movementSum(CashMovementType.WITHDRAWAL);
    const cashOut = cashExpenses._sum.amount ?? ZERO;
    return {
      byMethod: methods,
      salesTotal: methods.reduce((sum, row) => sum.add(row.amount), ZERO),
      cashSales,
      incomes,
      withdrawals,
      cashExpenses: cashOut,
      ordersPaid,
      /** Base + efectivo cobrado + ingresos − retiros − gastos pagados con la caja. */
      expectedCash: (openingAmount: Prisma.Decimal): Prisma.Decimal =>
        openingAmount.add(cashSales).add(incomes).sub(withdrawals).sub(cashOut),
    };
  }
}
