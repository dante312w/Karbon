import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  KitchenTicketStatus,
  OrderItemStatus,
  OrderStatus,
  type PaymentDto,
  PaymentMethod,
  type PaymentResultDto,
  PaymentStatus,
} from '@karbon/types';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user.js';
import { markIdempotentWrite } from '../../common/idempotency/idempotency-context.js';
import { badRequest, conflict, invalid, notFound } from '../../common/errors/domain-error.js';
import { decimalToMinor, minorToDecimal } from '../../common/money.js';
import { Prisma, type Order } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { Tx } from '../../prisma/prisma.types.js';
import { AuditService } from '../audit/audit.service.js';
import { FloorService } from '../floor/floor.service.js';
import { StockService } from '../inventory/stock.service.js';
import { OrderStore } from '../orders/order-store.service.js';
import { assertOrderEditable } from '../orders/order-rules.js';
import { SettingsService } from '../settings/settings.service.js';
import { StaffCallsService } from '../staff-calls/staff-calls.service.js';
import type { CreatePaymentDto, VoidPaymentDto } from './cash.dto.js';
import { toPaymentDto } from './cash.mapper.js';
import { CashService } from './cash.service.js';

const ZERO = new Prisma.Decimal(0);

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly store: OrderStore,
    private readonly cash: CashService,
    private readonly floor: FloorService,
    private readonly stock: StockService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly staffCalls: StaffCallsService,
  ) {}

  async listForOrder(orderId: string): Promise<PaymentDto[]> {
    const currency = await this.settings.currency();
    const payments = await this.prisma.payment.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
    });
    return payments.map((payment) => toPaymentDto(payment, currency));
  }

  /**
   * Registra un pago (varios pagos = pago mixto o cuenta dividida en partes). Al completar el
   * total: el pedido queda pagado, se descuenta el inventario por receta, se actualiza el
   * historial del cliente y la mesa pasa a "Pagada".
   */
  async pay(
    orderId: string,
    dto: CreatePaymentDto,
    user: AuthenticatedUser,
  ): Promise<PaymentResultDto> {
    const currency = await this.settings.currency();
    let changeMinor: number | null = null;
    let completed = false;
    let ingredientIds: string[] = [];

    const order = await this.prisma.$transaction(
      async (tx) => {
        // Atómico con el cobro: si confirma, la clave idempotente queda confirmada (KRB-06).
        await markIdempotentWrite(tx);
        const session = await this.cash.requireOpenSession(tx);
        const locked = await this.store.lock(tx, orderId);
        assertOrderEditable(locked.status);
        // Un plato sin enviar nunca llega a cocina: se cobraría algo que no se sirve.
        const unsent = await tx.orderItem.count({
          where: { orderId, status: OrderItemStatus.PENDING, product: { sendToKitchen: true } },
        });
        if (unsent > 0) {
          throw conflict(
            ErrorCode.ORDER_HAS_UNSENT_ITEMS,
            'Hay productos sin enviar a cocina o barra; envíalos antes de cobrar',
            { unsent },
          );
        }

        const paid = await this.paidAmount(tx, orderId);
        const pending = locked.total.sub(paid);
        const amount = minorToDecimal(dto.amount, currency);

        if (amount.isZero()) {
          // Saldo cero (o negativo en pedidos antiguos): se permite cerrar sin cobrar más.
          if (pending.gt(0)) throw badRequest('El monto debe ser mayor que cero');
        } else {
          if (amount.gt(pending)) {
            throw conflict(ErrorCode.PAYMENT_EXCEEDS_BALANCE, 'El pago supera el saldo pendiente', {
              pending: decimalToMinor(pending, currency),
            });
          }
          let tendered: Prisma.Decimal | null = null;
          let change: Prisma.Decimal | null = null;
          if (dto.method === PaymentMethod.CASH) {
            tendered = minorToDecimal(dto.tendered ?? dto.amount, currency);
            if (tendered.lt(amount))
              throw invalid(ErrorCode.INSUFFICIENT_TENDERED, 'El efectivo recibido no alcanza');
            change = tendered.sub(amount);
            changeMinor = decimalToMinor(change, currency);
          }
          await tx.payment.create({
            data: {
              orderId,
              cashSessionId: session.id,
              receivedById: user.id,
              method: dto.method,
              amount,
              tendered,
              change,
              reference: dto.reference ?? null,
            },
          });
        }

        completed = paid.add(amount).gte(locked.total);
        if (completed) {
          ingredientIds = await this.complete(tx, locked, session.id, user);
        } else {
          await tx.order.update({ where: { id: orderId }, data: { version: { increment: 1 } } });
        }
        return locked;
      },
      { timeout: 20_000 },
    );

    const dtoOut = await this.store.load(orderId);
    this.store.publishUpdated(dtoOut);
    await this.floor.publishTables([order.tableId]);
    await this.stock.publish(ingredientIds);
    if (dtoOut.status === OrderStatus.PAID) await this.staffCalls.resolveChargeCalls(orderId, user);
    return { order: dtoOut, change: changeMinor, completed };
  }

  /** Anula un pago del turno abierto; si el pedido estaba pagado, lo reabre y repone inventario. */
  async void(
    paymentId: string,
    dto: VoidPaymentDto,
    user: AuthenticatedUser,
  ): Promise<PaymentResultDto> {
    let ingredientIds: string[] = [];
    const target = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: { orderId: true, cashSessionId: true },
    });
    if (!target) throw notFound('El pago');
    const currency = await this.settings.currency();

    const order = await this.prisma.$transaction(
      async (tx) => {
        // Mismo orden de bloqueo que el cobro (caja → pedido): un cierre simultáneo espera a
        // que la anulación confirme, o la anulación se rechaza si la caja ya se cerró.
        await this.cash.lockOpenSession(
          tx,
          target.cashSessionId,
          'Solo se anulan pagos de la caja abierta',
        );
        // Con el pedido bloqueado, dos anulaciones simultáneas del mismo pago no pasan ambas.
        const locked = await this.store.lock(tx, target.orderId);
        const payment = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
        if (payment.status !== PaymentStatus.COMPLETED)
          throw conflict(ErrorCode.CONFLICT, 'El pago ya fue anulado');
        await tx.payment.update({
          where: { id: paymentId },
          data: {
            status: PaymentStatus.VOIDED,
            voidedAt: new Date(),
            voidReason: dto.reason,
            voidedById: user.id,
          },
        });
        if (locked.status === OrderStatus.PAID) {
          await tx.order.update({
            where: { id: locked.id },
            data: {
              status: OrderStatus.BILL_REQUESTED,
              closedAt: null,
              cashSessionId: null,
              version: { increment: 1 },
            },
          });
          ingredientIds = await this.stock.reverseSale(tx, locked.id, locked.number, user.id);
          if (locked.customerId) {
            await tx.customer.update({
              where: { id: locked.customerId },
              data: { visitsCount: { decrement: 1 }, totalSpent: { decrement: locked.total } },
            });
          }
          await this.floor.refreshStatuses(tx, [locked.tableId]);
        } else {
          await tx.order.update({ where: { id: locked.id }, data: { version: { increment: 1 } } });
        }
        await this.audit.log(
          {
            userId: user.id,
            action: 'payment.void',
            entity: 'payment',
            entityId: paymentId,
            metadata: {
              orderId: locked.id,
              reason: dto.reason,
              amount: decimalToMinor(payment.amount, currency),
            },
          },
          tx,
        );
        return locked;
      },
      { timeout: 20_000 },
    );

    const dtoOut = await this.store.load(order.id);
    this.store.publishUpdated(dtoOut);
    await this.floor.publishTables([order.tableId]);
    await this.stock.publish(ingredientIds);
    return { order: dtoOut, change: null, completed: false };
  }

  private async paidAmount(tx: Tx, orderId: string): Promise<Prisma.Decimal> {
    const result = await tx.payment.aggregate({
      where: { orderId, status: PaymentStatus.COMPLETED },
      _sum: { amount: true },
    });
    return result._sum.amount ?? ZERO;
  }

  private async complete(
    tx: Tx,
    order: Order,
    sessionId: string,
    user: AuthenticatedUser,
  ): Promise<string[]> {
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: OrderStatus.PAID,
        closedAt: new Date(),
        cashSessionId: sessionId,
        version: { increment: 1 },
      },
    });
    const ingredientIds = await this.stock.applySale(tx, order.id, order.number, user.id);
    // Lo que se entrega directo (bebida de mostrador) y seguía "sin enviar" ya se sirvió.
    await tx.orderItem.updateMany({
      where: { orderId: order.id, status: OrderItemStatus.PENDING },
      data: { status: OrderItemStatus.SENT },
    });
    await this.closeReadyTickets(tx, order.id, user);
    if (order.customerId) {
      await tx.customer.update({
        where: { id: order.customerId },
        data: {
          visitsCount: { increment: 1 },
          totalSpent: { increment: order.total },
          lastVisitAt: new Date(),
        },
      });
    }
    const otherActive = order.tableId
      ? (await this.floor.activeOrderIds(tx, order.tableId)).filter((id) => id !== order.id)
      : [];
    // La mesa queda "Pagada" (por limpiar) solo si no quedan otras cuentas abiertas en ella.
    await this.floor.refreshStatuses(
      tx,
      [order.tableId],
      order.tableId && otherActive.length === 0 ? [order.tableId] : [],
    );
    return ingredientIds;
  }

  /**
   * Una cuenta cobrada ya se sirvió: lo que seguía "Listo" sin confirmar se da por entregado para
   * que no quede colgado en el KDS ni en la mesa. `delivered_by_id` nulo marca que fue el sistema.
   * Lo que aún se prepara (p. ej. para llevar pagado por adelantado) sigue su curso normal.
   */
  private async closeReadyTickets(tx: Tx, orderId: string, user: AuthenticatedUser): Promise<void> {
    const ready = await tx.kitchenTicket.findMany({
      where: { orderId, status: KitchenTicketStatus.READY },
      select: { id: true },
    });
    if (ready.length === 0) return;
    const ticketIds = ready.map((ticket) => ticket.id);
    await tx.kitchenTicket.updateMany({
      where: { id: { in: ticketIds } },
      data: { status: KitchenTicketStatus.DELIVERED, deliveredAt: new Date(), deliveredById: null },
    });
    await this.audit.log(
      {
        userId: user.id,
        action: 'order.auto_deliver',
        entity: 'order',
        entityId: orderId,
        metadata: { ticketIds, tickets: ticketIds.length },
      },
      tx,
    );
  }
}
