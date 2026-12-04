/** Avatar de la persona solo si es un .glb del propio origen (nunca una URL externa). */
export function safeAvatarPath(path: string | null | undefined): string | null {
  return path && /^\/[\w\-/.]+\.glb$/.test(path) ? path : null;
}
