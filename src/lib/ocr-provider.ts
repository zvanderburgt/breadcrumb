import {
  extractGroceryItemsWithAutoSelect,
  extractGroceryItemsWithOpenRouter,
  getAutoSelectModel,
  getSelectedOpenRouterModel,
  hasOpenRouterApiKey,
  setOpenRouterApiKey,
} from './ocr-openrouter';
import {
  extractGroceryItemsWithOpenCode,
  getOpenCodeEndpoint,
  getSelectedOpenCodeModel,
  setOpenCodeApiKey,
} from './ocr-opencode';
import { VISION_PROVIDERS, extractWithVision, getVisionApiKey, getVisionModel, setVisionApiKey, type VisionProvider } from './ocr-vision';
import type { ExtractedItem } from './ocr-shared';

export type OcrProvider = 'openrouter' | 'opencode' | VisionProvider;

const OCR_PROVIDER_KEY = 'ocr-provider';

export const OCR_PROVIDERS: ReadonlyArray<{ id: OcrProvider; label: string; description: string }> = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    description: 'Free vision models via OpenRouter. Needs an OpenRouter API key.',
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    description: 'Routes scans through an OpenCode endpoint (relay by default).',
  },
  {
    id: 'codex',
    label: VISION_PROVIDERS.codex.label,
    description: 'Scan with an OpenAI model using your OpenAI API key. API charges may apply.',
  },
  {
    id: 'claude',
    label: VISION_PROVIDERS.claude.label,
    description: 'Scan with Claude using your Anthropic API key. API charges may apply.',
  },
];

export function getOcrProvider(): OcrProvider {
  try {
    const stored = window.localStorage.getItem(OCR_PROVIDER_KEY);
    return OCR_PROVIDERS.find(entry => entry.id === stored)?.id ?? 'openrouter';
  } catch {
    return 'openrouter';
  }
}

export function setOcrProvider(provider: OcrProvider): void {
  try {
    window.localStorage.setItem(OCR_PROVIDER_KEY, provider);
  } catch {
    // localStorage may be unavailable
  }
}

export function getOcrProviderLabel(provider: OcrProvider = getOcrProvider()): string {
  return OCR_PROVIDERS.find((entry) => entry.id === provider)?.label ?? 'OpenRouter';
}

export function setOcrApiKey(provider: OcrProvider, key: string): void {
  if (provider === 'openrouter') setOpenRouterApiKey(key);
  else if (provider === 'opencode') setOpenCodeApiKey(key);
  else setVisionApiKey(provider, key);
}

export function isOcrProviderConfigured(provider: OcrProvider = getOcrProvider()): boolean {
  // The OpenCode relay can supply its own key.
  if (provider === 'opencode') return !!getOpenCodeEndpoint();
  if (provider === 'openrouter') return hasOpenRouterApiKey();
  return !!getVisionApiKey(provider);
}

export function getActiveOcrModel(provider: OcrProvider = getOcrProvider()): string {
  if (provider === 'opencode') return getSelectedOpenCodeModel();
  if (provider === 'openrouter') return getSelectedOpenRouterModel();
  return getVisionModel(provider);
}

export async function extractGroceryItems(
  imageDataUrl: string,
  provider: OcrProvider = getOcrProvider(),
): Promise<ExtractedItem[]> {
  if (provider === 'opencode') {
    return extractGroceryItemsWithOpenCode(imageDataUrl, getSelectedOpenCodeModel());
  }
  if (provider === 'openrouter') {
    return getAutoSelectModel()
      ? extractGroceryItemsWithAutoSelect(imageDataUrl)
      : extractGroceryItemsWithOpenRouter(imageDataUrl, getSelectedOpenRouterModel());
  }
  return extractWithVision(provider, imageDataUrl);
}
