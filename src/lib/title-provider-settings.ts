export interface PreviewTitleProvider {
  base_url: string
  model: string
  has_api_key: boolean
}

export function needsTitleProviderKey(
  provider: Pick<PreviewTitleProvider, 'base_url' | 'has_api_key'> | null,
  baseUrl: string,
): boolean {
  return !provider?.has_api_key || provider.base_url !== baseUrl.trim()
}

// Project saved settings onto the public fields, including fixtures from
// earlier previews that persisted the raw key.
export function restorePreviewTitleProvider(
  saved: (Omit<PreviewTitleProvider, 'has_api_key'> & { has_api_key?: boolean; api_key?: string }) | null,
): PreviewTitleProvider | null {
  if (!saved) return null
  return { base_url: saved.base_url, model: saved.model, has_api_key: saved.has_api_key ?? Boolean(saved.api_key) }
}
