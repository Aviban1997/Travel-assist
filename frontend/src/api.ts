import type { DraftStop, Trip, TripInput, TripItem, TripItemInput } from "./types";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { message?: string | string[] } | null;
    const message = Array.isArray(body?.message) ? body.message.join(", ") : body?.message;
    throw new Error(message || `Request failed (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  mapConfig: (signal: AbortSignal) => request<{ cartoTileUrl: string | null }>("/map-config", { signal, cache: "no-store" }),
  draftItinerary: (tripId: string, preferences: string) =>
    request<{ items: DraftStop[] }>(`/trips/${encodeURIComponent(tripId)}/itinerary/draft`, { method: "POST", body: JSON.stringify({ preferences }) }),
  saveItinerary: (tripId: string, items: DraftStop[]) =>
    request<{ added: number; skipped: number }>(`/trips/${encodeURIComponent(tripId)}/itinerary/save`, { method: "POST", body: JSON.stringify({ items }) }),
  trips: () => request<Trip[]>("/trips"),
  createTrip: (input: TripInput) =>
    request<Trip>("/trips", { method: "POST", body: JSON.stringify(input) }),
  updateTrip: (id: string, input: TripInput) =>
    request<Trip>(`/trips/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteTrip: (id: string) =>
    request<{ deleted: boolean }>(`/trips/${id}`, { method: "DELETE" }),
  createItem: (tripId: string, input: TripItemInput) =>
    request<TripItem>(`/trips/${tripId}/items`, { method: "POST", body: JSON.stringify(input) }),
  updateItem: (tripId: string, itemId: string, input: TripItemInput) =>
    request<TripItem>(`/trips/${tripId}/items/${itemId}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteItem: (tripId: string, itemId: string) =>
    request<{ deleted: boolean }>(`/trips/${tripId}/items/${itemId}`, { method: "DELETE" }),
};
