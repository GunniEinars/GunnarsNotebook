// src/renderer/lib/searchProvider.ts

export type SearchProviderName = 'duckduckgo';

export interface SearchProviderOptions {
  timeoutMs?: number;
  baseUrl?: string;
}

export interface SearchQueryOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  noHtml?: boolean;
  skipDisambig?: boolean;
}

export interface SearchResultItem {
  type: 'instant_answer' | 'topic' | 'related_topic';
  title: string;
  description?: string;
  url?: string;
  source?: string;
}

export interface SearchResponse {
  provider: SearchProviderName;
  query: string;
  heading?: string;
  abstract?: string;
  abstractUrl?: string;
  image?: string;
  answer?: string;
  answerType?: string;
  definition?: string;
  definitionUrl?: string;
  entity?: string;
  results: SearchResultItem[];
  raw?: unknown;
}

export interface SearchProvider {
  readonly name: SearchProviderName;
  search(query: string, options?: SearchQueryOptions): Promise<SearchResponse>;
}

export class SearchProviderError extends Error {
  readonly provider: SearchProviderName;
  readonly cause?: unknown;

  constructor(provider: SearchProviderName, message: string, cause?: unknown) {
    super(message);
    this.name = 'SearchProviderError';
    this.provider = provider;
    this.cause = cause;
  }
}

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_BASE_URL = 'https://api.duckduckgo.com/';

function sanitizeQuery(query: string): string {
  return query.trim().replace(/\s+/g, ' ');
}

function buildTimeoutSignal(timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  return {
    signal: controller.signal,
    cleanup: () => window.clearTimeout(timeoutId),
  };
}

function mergeSignals(signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const validSignals = signals.filter(Boolean) as AbortSignal[];
  if (validSignals.length === 0) return undefined;
  if (validSignals.length === 1) return validSignals[0];

  const controller = new AbortController();

  const onAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort();
    }
  };

  for (const signal of validSignals) {
    if (signal.aborted) {
      controller.abort();
      return controller.signal;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  return controller.signal;
}

type DuckDuckGoTopic = {
  FirstURL?: string;
  Icon?: {
    Height?: string;
    URL?: string;
    Width?: string;
  };
  Result?: string;
  Text?: string;
  Topics?: DuckDuckGoTopic[];
  Name?: string;
};

type DuckDuckGoResponse = {
  Abstract?: string;
  AbstractSource?: string;
  AbstractText?: string;
  AbstractURL?: string;
  Answer?: string;
  AnswerType?: string;
  Definition?: string;
  DefinitionSource?: string;
  DefinitionURL?: string;
  Entity?: string;
  Heading?: string;
  Image?: string;
  RelatedTopics?: DuckDuckGoTopic[];
  Results?: DuckDuckGoTopic[];
  Type?: string;
};

function stripHtml(input?: string): string | undefined {
  if (!input) return input;
  return input.replace(/<[^>]*>/g, '').trim();
}

function normalizeTopic(
  topic: DuckDuckGoTopic,
  type: SearchResultItem['type']
): SearchResultItem | null {
  const title = stripHtml(topic.Text) || stripHtml(topic.Result);
  const url = topic.FirstURL;

  if (!title && !url) return null;

  return {
    type,
    title: title || url || 'Untitled',
    url,
    description: title,
    source: 'DuckDuckGo',
  };
}

function flattenRelatedTopics(topics: DuckDuckGoTopic[] | undefined): SearchResultItem[] {
  if (!topics?.length) return [];

  const out: SearchResultItem[] = [];

  for (const topic of topics) {
    if (Array.isArray(topic.Topics) && topic.Topics.length > 0) {
      out.push(...flattenRelatedTopics(topic.Topics));
      continue;
    }

    const normalized = normalizeTopic(topic, 'related_topic');
    if (normalized) out.push(normalized);
  }

  return out;
}

function normalizeResults(data: DuckDuckGoResponse): SearchResultItem[] {
  const items: SearchResultItem[] = [];

  if (data.AbstractText || data.AbstractURL) {
    items.push({
      type: 'instant_answer',
      title: data.Heading || 'Instant Answer',
      description: data.AbstractText || data.Abstract,
      url: data.AbstractURL,
      source: data.AbstractSource || 'DuckDuckGo',
    });
  }

  if (Array.isArray(data.Results)) {
    for (const item of data.Results) {
      const normalized = normalizeTopic(item, 'topic');
      if (normalized) items.push(normalized);
    }
  }

  items.push(...flattenRelatedTopics(data.RelatedTopics));

  return items;
}

export class DuckDuckGoSearchProvider implements SearchProvider {
  readonly name = 'duckduckgo' as const;

  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: SearchProviderOptions = {}) {
    this.baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async search(query: string, options: SearchQueryOptions = {}): Promise<SearchResponse> {
    const normalizedQuery = sanitizeQuery(query);

    if (!normalizedQuery) {
      throw new SearchProviderError(this.name, 'Search query cannot be empty.');
    }

    const timeout = options.timeoutMs ?? this.timeoutMs;
    const timeoutSignal = buildTimeoutSignal(timeout);
    const signal = mergeSignals([options.signal, timeoutSignal.signal]);

    try {
      const url = new URL(this.baseUrl);
      url.searchParams.set('q', normalizedQuery);
      url.searchParams.set('format', 'json');
      url.searchParams.set('no_html', String(options.noHtml ?? true ? 1 : 0));
      url.searchParams.set('skip_disambig', String(options.skipDisambig ?? true ? 1 : 0));
      url.searchParams.set('no_redirect', '1');

      const response = await fetch(url.toString(), {
        method: 'GET',
        signal,
        headers: {
          Accept: 'application/json',
        },
      });

      if (!response.ok) {
        throw new SearchProviderError(
          this.name,
          `DuckDuckGo request failed with status ${response.status}.`
        );
      }

      const data = (await response.json()) as DuckDuckGoResponse;

      return {
        provider: this.name,
        query: normalizedQuery,
        heading: data.Heading,
        abstract: data.AbstractText || data.Abstract,
        abstractUrl: data.AbstractURL,
        image: data.Image,
        answer: data.Answer,
        answerType: data.AnswerType,
        definition: data.Definition,
        definitionUrl: data.DefinitionURL,
        entity: data.Entity,
        results: normalizeResults(data),
        raw: data,
      };
    } catch (error) {
      if (error instanceof SearchProviderError) {
        throw error;
      }

      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new SearchProviderError(this.name, 'DuckDuckGo search request timed out or was aborted.', error);
      }

      throw new SearchProviderError(this.name, 'DuckDuckGo search failed.', error);
    } finally {
      timeoutSignal.cleanup();
    }
  }
}

export function createSearchProvider(
  provider: SearchProviderName,
  options?: SearchProviderOptions
): SearchProvider {
  switch (provider) {
    case 'duckduckgo':
      return new DuckDuckGoSearchProvider(options);
    default:
      throw new Error(`Unsupported search provider: ${provider satisfies never}`);
  }
}



