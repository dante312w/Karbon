import { queryKeys, useApi, useApiMutation } from '@karbon/client';
import type { BackupDto, BackupStatusDto } from '@karbon/types';
import {
  Badge,
  Button,
  type Column,
  DataTable,
  Dialog,
  DialogContent,
  Field,
  Input,
  notifyError,
  toast,
} from '@karbon/ui';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangleIcon,
  FolderOpenIcon,
  HardDriveIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  ShieldXIcon,
} from 'lucide-react';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';

/** Mismo mínimo que el servidor (`MIN_BACKUP_PASSWORD_LENGTH`). */
const MIN_PASSWORD = 12;
const STATUS_KEY = [...queryKeys.system, 'backups', 'status'] as const;
const EXTERNAL_KEY = [...queryKeys.system, 'backups', 'external'] as const;

/** Copia externa cifrada y prueba de restauración (ADR 0017). */
export function BackupProtection({
  canWrite,
  onRestored,
}: {
  canWrite: boolean;
  onRestored: () => void;
}) {
  const api = useApi();
  const status = useQuery({ queryKey: STATUS_KEY, queryFn: api.system.backupStatus, retry: false });
  if (!status.data) return null;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ExternalCopy status={status.data} canWrite={canWrite} />
      <Verification status={status.data} canWrite={canWrite} />
      {status.data.external.configured ? (
        <ExternalBackups canWrite={canWrite} onRestored={onRestored} />
      ) : null}
    </div>
  );
}

function ExternalCopy({ status, canWrite }: { status: BackupStatusDto; canWrite: boolean }) {
  const api = useApi();
  const { external } = status;
  const [editing, setEditing] = useState(false);
  const [directory, setDirectory] = useState(external.directory ?? '');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const invalidate = [STATUS_KEY, EXTERNAL_KEY];
  const configure = useApiMutation(
    () => api.system.configureExternalBackup({ directory: directory.trim(), password }),
    invalidate,
    {
      onSuccess: () => {
        setEditing(false);
        setPassword('');
        setConfirmation('');
        toast.success('Copia externa activada: el último respaldo ya quedó en la carpeta');
      },
      onError: notifyError,
    },
  );
  const disable = useApiMutation(() => api.system.disableExternalBackup(), invalidate, {
    onSuccess: () => toast.success('Copia externa desactivada'),
    onError: notifyError,
  });
  const mismatch = confirmation.length > 0 && confirmation !== password;
  const ready =
    directory.trim().length > 2 && password.length >= MIN_PASSWORD && confirmation === password;
  const showForm = canWrite && (editing || !external.configured);

  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-center gap-2 font-semibold">
        <HardDriveIcon className="size-4 text-muted-foreground" /> Copia externa cifrada
      </div>
      {external.configured ? (
        <div className="flex flex-col gap-1 text-sm">
          <code className="break-all">{external.directory}</code>
          <span className="text-muted-foreground">
            {external.lastCopyAt
              ? `Última copia: ${formatDateTime(external.lastCopyAt)}`
              : 'Aún no se ha copiado ningún respaldo'}
          </span>
          {external.lastError ? (
            <p className="flex items-start gap-1 text-destructive" role="alert">
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" /> {external.lastError}
            </p>
          ) : null}
          {external.sameDiskAsData ? (
            <p className="flex items-start gap-1 text-amber-600 dark:text-amber-400">
              <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" /> Esta carpeta está en el mismo
              disco que Karbon: si el disco falla, se pierden las dos. Usa una USB o un disco
              externo.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Guarda una copia de cada respaldo en una USB o disco externo, protegida con una clave. Si
          este equipo se daña, con esa copia y la clave se recupera todo en otro equipo.
        </p>
      )}

      {showForm ? (
        <div className="flex flex-col gap-3">
          <Field label="Carpeta">
            {(id) => (
              <div className="flex gap-2">
                <Input
                  id={id}
                  value={directory}
                  placeholder="E:\Respaldos Karbon"
                  onChange={(event) => {
                    setDirectory(event.target.value);
                  }}
                />
                {window.karbon ? (
                  <Button
                    variant="outline"
                    type="button"
                    onClick={() => {
                      void window.karbon
                        ?.chooseFolder('Carpeta para las copias de los respaldos')
                        .then((chosen) => {
                          if (chosen) setDirectory(chosen);
                        })
                        .catch(notifyError);
                    }}
                  >
                    <FolderOpenIcon /> Elegir
                  </Button>
                ) : null}
              </div>
            )}
          </Field>
          <Field
            label="Clave de respaldos"
            hint={`Mínimo ${String(MIN_PASSWORD)} caracteres. Anótala en un lugar seguro: sin ella las copias no se pueden abrir.`}
          >
            {(id) => (
              <Input
                id={id}
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
              />
            )}
          </Field>
          <Field
            label="Repite la clave"
            {...(mismatch ? { error: 'Las claves no coinciden' } : {})}
          >
            {(id) => (
              <Input
                id={id}
                type="password"
                autoComplete="new-password"
                value={confirmation}
                onChange={(event) => {
                  setConfirmation(event.target.value);
                }}
              />
            )}
          </Field>
          {external.configured ? (
            <p className="text-xs text-muted-foreground">
              Las copias que ya están en la carpeta siguen abriéndose con la clave anterior.
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button
              disabled={!ready || configure.isPending}
              onClick={() => {
                configure.mutate(undefined);
              }}
            >
              {configure.isPending ? 'Guardando…' : 'Guardar y copiar ahora'}
            </Button>
            {editing ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setEditing(false);
                }}
              >
                Cancelar
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {canWrite && external.configured && !editing ? (
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setEditing(true);
            }}
          >
            Cambiar carpeta o clave
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={disable.isPending}
            onClick={() => {
              disable.mutate(undefined);
            }}
          >
            Desactivar
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Verification({ status, canWrite }: { status: BackupStatusDto; canWrite: boolean }) {
  const api = useApi();
  const verify = useApiMutation(() => api.system.verifyBackup(), [STATUS_KEY], {
    onSuccess: (result) => {
      if (result.ok) toast.success('El último respaldo se restauró bien en una base de prueba');
      else toast.error(result.message);
    },
    onError: notifyError,
  });
  const last = status.verification;
  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-center gap-2 font-semibold">
        {last && !last.ok ? (
          <ShieldXIcon className="size-4 text-destructive" />
        ) : (
          <ShieldCheckIcon className="size-4 text-muted-foreground" />
        )}
        Prueba de restauración
      </div>
      <p className="text-sm text-muted-foreground">
        Cada mes Karbon restaura el último respaldo en una base aparte para comprobar que sirve. Tus
        datos no se tocan.
      </p>
      {last ? (
        <div className="flex flex-col gap-1 text-sm">
          <Badge variant={last.ok ? 'default' : 'destructive'} className="w-fit">
            {last.ok ? 'Funciona' : 'Falló'}
          </Badge>
          <span>{last.message}</span>
          <span className="text-muted-foreground">{formatDateTime(last.checkedAt)}</span>
        </div>
      ) : (
        <p className="text-sm">Todavía no se ha probado.</p>
      )}
      {canWrite ? (
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          disabled={verify.isPending}
          onClick={() => {
            verify.mutate(undefined);
          }}
        >
          {verify.isPending ? 'Probando…' : 'Probar ahora'}
        </Button>
      ) : null}
    </div>
  );
}

function ExternalBackups({ canWrite, onRestored }: { canWrite: boolean; onRestored: () => void }) {
  const api = useApi();
  const copies = useQuery({
    queryKey: EXTERNAL_KEY,
    queryFn: api.system.externalBackups,
    retry: false,
  });
  const [restoring, setRestoring] = useState<BackupDto | null>(null);
  const columns: Column<BackupDto>[] = [
    { key: 'date', header: 'Copia externa', cell: (copy) => formatDateTime(copy.createdAt) },
    {
      key: 'actions',
      header: '',
      align: 'right',
      cell: (copy) =>
        canWrite ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setRestoring(copy);
            }}
          >
            <RotateCcwIcon /> Restaurar
          </Button>
        ) : null,
    },
  ];
  return (
    <div className="flex flex-col gap-2 lg:col-span-2">
      {copies.isError ? (
        <p className="text-sm text-muted-foreground">
          No se puede leer la carpeta externa. Revisa que la USB esté conectada.
        </p>
      ) : null}
      {copies.data ? (
        <DataTable
          columns={columns}
          rows={copies.data}
          rowKey={(copy) => copy.fileName}
          empty={<p className="text-sm text-muted-foreground">Aún no hay copias externas.</p>}
        />
      ) : null}
      <RestoreExternalDialog
        copy={restoring}
        onClose={() => {
          setRestoring(null);
        }}
        onRestored={onRestored}
      />
    </div>
  );
}

function RestoreExternalDialog({
  copy,
  onClose,
  onRestored,
}: {
  copy: BackupDto | null;
  onClose: () => void;
  onRestored: () => void;
}) {
  const api = useApi();
  const [password, setPassword] = useState('');
  const restore = useApiMutation(
    () => api.system.restoreExternalBackup(copy?.fileName ?? '', { password }),
    [],
    {
      onSuccess: () => {
        setPassword('');
        onClose();
        onRestored();
      },
      onError: notifyError,
    },
  );
  return (
    <Dialog
      open={copy !== null}
      onOpenChange={(open) => {
        if (!open) {
          setPassword('');
          onClose();
        }
      }}
    >
      <DialogContent
        title="Restaurar copia externa"
        description={`Se reemplazan TODOS los datos por los guardados el ${copy ? formatDateTime(copy.createdAt) : ''}, y antes se guarda un respaldo del estado actual. Mientras tanto, las demás terminales quedan en pausa.`}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>
              Volver
            </Button>
            <Button
              variant="destructive"
              disabled={password.length === 0 || restore.isPending}
              onClick={() => {
                restore.mutate(undefined);
              }}
            >
              {restore.isPending ? 'Restaurando…' : 'Restaurar'}
            </Button>
          </>
        }
      >
        <Field label="Clave de respaldos">
          {(id) => (
            <Input
              id={id}
              type="password"
              autoComplete="off"
              autoFocus
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
              }}
            />
          )}
        </Field>
      </DialogContent>
    </Dialog>
  );
}
