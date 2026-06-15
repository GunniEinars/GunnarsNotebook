// src/renderer/lib/searchService.ts
import { createSearchProvider, type SearchResponse } from './searchProvider';

class SearchService {
  private provider = createSearchProvider('duckduckgo');

  async search(query: string): Promise<SearchResponse> {
    return this.provider.search(query);
  }
}

export const searchService = new SearchService();



