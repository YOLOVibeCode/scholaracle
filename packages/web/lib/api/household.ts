import type { IHouseholdSourcesResponse } from '@scholaracle/contracts';
import { apiClient } from './client';

export type { IHouseholdSourcesResponse } from '@scholaracle/contracts';

export const householdApi = {
  async getSources(): Promise<IHouseholdSourcesResponse> {
    return apiClient.get<IHouseholdSourcesResponse>('/household/sources');
  },
};
