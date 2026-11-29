import type { StyleId } from '@dressit/shared';

/**
 * Flat-lay photos (no people) illustrating each style, generated with the local FLUX.2 klein model
 * and bundled as 512×640 WebP files (~15–60 KB each).
 */
export const STYLE_IMAGES: Record<StyleId, number> = {
  casual: require('../../../assets/images/styles/casual.webp'),
  formal: require('../../../assets/images/styles/formal.webp'),
  deportivo: require('../../../assets/images/styles/deportivo.webp'),
  streetwear: require('../../../assets/images/styles/streetwear.webp'),
  elegante: require('../../../assets/images/styles/elegante.webp'),
  minimalista: require('../../../assets/images/styles/minimalista.webp'),
  clasico: require('../../../assets/images/styles/clasico.webp'),
  bohemio: require('../../../assets/images/styles/bohemio.webp'),
  romantico: require('../../../assets/images/styles/romantico.webp'),
  rockero: require('../../../assets/images/styles/rockero.webp'),
  preppy: require('../../../assets/images/styles/preppy.webp'),
  vintage: require('../../../assets/images/styles/vintage.webp'),
  utilitario: require('../../../assets/images/styles/utilitario.webp'),
  athleisure: require('../../../assets/images/styles/athleisure.webp'),
};
