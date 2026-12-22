export const BACKGROUND_MODELS = [
  'u2netp',
  'isnet-general-use',
  'birefnet-general-lite',
  'birefnet-general',
] as const;

export type BackgroundModel = (typeof BACKGROUND_MODELS)[number];

export interface BackgroundModelInfo {
  readonly id: BackgroundModel;
  readonly label: string;
  readonly description: string;
  readonly quality: 'fast' | 'balanced' | 'high';
}

export const BACKGROUND_MODEL_INFO: readonly BackgroundModelInfo[] = [
  {
    id: 'u2netp',
    label: 'Fast',
    description: 'Smallest model. Best for quick previews and weak CPUs.',
    quality: 'fast',
  },
  {
    id: 'isnet-general-use',
    label: 'Standard (IS-Net)',
    description: 'Legacy balanced model. Faster on older CPUs with moderate edge detail.',
    quality: 'balanced',
  },
  {
    id: 'birefnet-general-lite',
    label: 'Balanced (BiRefNet Lite)',
    description: 'Default model. Clean, sharp edges while staying fast and memory-friendly.',
    quality: 'balanced',
  },
  {
    id: 'birefnet-general',
    label: 'High quality (slower)',
    description: 'Best-quality model. Uses substantially more CPU and memory.',
    quality: 'high',
  },
];

export const BACKGROUND_MODES = ['transparent', 'solid', 'blur'] as const;

export type BackgroundMode = (typeof BACKGROUND_MODES)[number];

export interface BackgroundRemovalRequest {
  readonly model: BackgroundModel;
  readonly timeoutMs: number;
  readonly alphaMatting?: boolean;
}

/**
 * Small interface implemented by the HTTP client in src/jobs. Keeping it here
 * lets the conversion core stay independent from Fastify and from fetch.
 */
export interface BackgroundRemovalService {
  remove(input: Buffer, request: BackgroundRemovalRequest): Promise<Buffer>;
}
