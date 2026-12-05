import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { SignedPhoto } from "@/types";

export type PublishedReview = { id: string; overall: string; rating: number; photo_paths: string[]; created_at: string };
export async function reviewPhotos(paths: string[]): Promise<SignedPhoto[]> {
  const client = await createClient();
  if (!paths.length) return [];
  const { data, error } = await client.storage.from("order-media").createSignedUrls(paths, 300);
  if (error) throw new Error("We couldn't load the review photos.");
  const urls = new Map((data ?? []).map(photo => [photo.path, photo.signedUrl]));
  return paths.map(path => ({ path, url: urls.get(path) ?? null }));
}
