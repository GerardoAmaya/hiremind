import {
  clientControlMessageSchema,
  serverMessageSchema,
  type ClientControlMessage,
  type ServerMessage,
} from '@hiremind/shared';

/**
 * Codificación del protocolo web <-> gateway de voz (packages/shared/src/voice-protocol.ts).
 * Todo mensaje de control entrante se valida con el esquema compartido; lo que no cuadra se ignora.
 */
export function parseServerMessage(raw: string): ServerMessage | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = serverMessageSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** Serializa un mensaje de control validándolo antes con la lista blanca del contrato. */
export function encodeControl(message: ClientControlMessage): string {
  return JSON.stringify(clientControlMessageSchema.parse(message));
}
