import {
  safeSocialLink,
  SOCIAL_NETWORKS,
  type SocialLinks,
  type SocialNetwork,
} from '@hiremind/shared';
import type { SocialLinkItem } from '@hiremind/ui';

/**
 * Enlaces a redes listos para pintar, en orden fijo (LinkedIn, GitHub, X, Instagram). Cada uno se
 * vuelve a validar con la misma regla del contrato (https, sin credenciales ni puerto, dominio de
 * esa red) antes de llegar a un href: lo que venga de la API y no cumpla, no se pinta.
 */
export function socialItems(
  links: SocialLinks,
  label: (network: SocialNetwork) => string,
): SocialLinkItem[] {
  return SOCIAL_NETWORKS.flatMap((network) => {
    const href = safeSocialLink(network, links[network]);
    return href === null ? [] : [{ network, href, label: label(network) }];
  });
}
