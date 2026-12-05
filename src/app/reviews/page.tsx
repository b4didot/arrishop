import Link from "@/components/app-link";
import { EmptyState, PageHeading } from "@/components/ui";
import { ReviewCard } from "@/components/review-card";
import { createClient } from "@/lib/supabase/server";
import { reviewPhotos, type PublishedReview } from "@/lib/reviews";

export const metadata = { title: "Reviews" };
export default async function Reviews({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const params = await searchParams;
  const page = Math.floor(Math.max(1, Math.min(41667, Number(params.page) || 1)));
  const offset = (Math.floor(page) - 1) * 24;
  const client = await createClient();
  const { data, error } = await client.rpc("published_reviews", { page_offset: offset });
  if (error) throw new Error("We couldn't load reviews. Please try again.");
  const reviews = (data ?? []) as PublishedReview[];
  const photos = await reviewPhotos([...new Set(reviews.flatMap(review => review.photo_paths))]);
  return <div className="container page-container"><PageHeading eyebrow="ARRIE STORE" title="Reviews" />
    {reviews.length ? <div className="product-admin-grid">{reviews.map(review => <article key={review.id} className="panel"><ReviewCard overall={review.overall} rating={review.rating} createdAt={review.created_at} photos={photos.filter(photo => review.photo_paths.includes(photo.path))} /></article>)}</div> : <EmptyState title="No reviews yet" description="Customer reviews will appear here when the shop shares them." />}
    <nav className="pagination" aria-label="Review pages">{page > 1 && <Link href={`/reviews?page=${Math.floor(page) - 1}`} className="button button-outline">Previous</Link>}{reviews.length === 24 && <Link href={`/reviews?page=${Math.floor(page) + 1}`} className="button button-outline">Next</Link>}</nav>
  </div>;
}
