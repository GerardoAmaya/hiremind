import { useId, type ReactNode } from 'react';
import { Button } from './button';
import { Modal } from './modal';

export interface ConfirmDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly children?: ReactNode;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly tone?: 'primary' | 'danger';
  readonly busy?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

/** Confirmación para acciones con efecto (cancelar, reenviar). El foco inicial va a "volver". */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel,
  tone = 'primary',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const bodyId = useId();
  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onCancel}
      labelledBy={titleId}
      describedBy={children ? bodyId : undefined}
      initialFocus="[data-confirm-cancel]"
      className="p-6"
    >
      <h2 id={titleId} className="font-condensed text-2xl font-semibold">
        {title}
      </h2>
      {children ? (
        <div id={bodyId} className="mt-2 text-sm text-text-2">
          {children}
        </div>
      ) : null}
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button variant="ghost" onClick={onCancel} disabled={busy} data-confirm-cancel="">
          {cancelLabel}
        </Button>
        <Button
          variant={tone === 'danger' ? 'danger' : 'primary'}
          onClick={onConfirm}
          loading={busy}
        >
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
