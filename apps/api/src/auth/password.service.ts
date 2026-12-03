import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';

// Parámetros mínimos recomendados por OWASP para Argon2id: 19 MiB, 2 iteraciones, 1 hilo.
const OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

@Injectable()
export class PasswordService {
  // Hash señuelo para que un email inexistente tarde lo mismo que uno real (anti-enumeración).
  private dummyHash: Promise<string> | undefined;

  hash(password: string): Promise<string> {
    return argon2.hash(password, OPTIONS);
  }

  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  /** Gasta el mismo tiempo que una verificación real y siempre devuelve false. */
  async verifyDummy(password: string): Promise<false> {
    this.dummyHash ??= argon2.hash(randomBytes(32).toString('hex'), OPTIONS);
    await this.verify(await this.dummyHash, password);
    return false;
  }
}
