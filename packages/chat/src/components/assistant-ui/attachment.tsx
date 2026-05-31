import type { ReactNode } from "react";

/**
 * Attachment UI placeholders.
 *
 * The current chat runtime (mock/demo/real external store) has no attachment
 * adapter wired, so these render nothing. They exist so the Thread shell from
 * the design reference can import them unchanged; swap in real
 * `ComposerPrimitive.Attachments` / `AttachmentPrimitive` wiring once the
 * runtime exposes an attachment adapter.
 */

export function ComposerAttachments(): ReactNode {
  return null;
}

export function ComposerAddAttachment(): ReactNode {
  return null;
}

export function UserMessageAttachments(): ReactNode {
  return null;
}
