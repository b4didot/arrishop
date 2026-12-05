import Link from "@/components/app-link";
import { ActionForm } from "@/components/action-form";
import { PageHeading } from "@/components/ui";
import { ReviewCard } from "@/components/review-card";
import { setReviewVisibility } from "@/app/workflow-actions";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { reviewPhotos } from "@/lib/reviews";
import type { OrderReview } from "@/types";

export default async function AdminReviews() {
  await requireAdmin();
  const client = await createClient();
  const reviews: OrderReview[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await client.from("order_reviews").select("*").order("created_at", { ascending: false }).order("id").range(offset, offset + 99);
    if (error) throw new Error("We couldn't load reviews.");
    reviews.push(...(data ?? []) as OrderReview[]);
    if ((data?.length ?? 0) < 100) break;
  }
  const photos = await reviewPhotos([...new Set(reviews.flatMap(review => review.photo_paths))]);
  return <><PageHeading title="Reviews" description="Manage the customer reviews shown in the shop." />
    <div className="product-admin-grid">{reviews.map(review => <article className="panel" key={review.id}>
      <ReviewCard overall={review.overall} rating={review.rating ?? null} createdAt={review.created_at} photos={photos.filter(photo => review.photo_paths.includes(photo.path))} />
      <p className="small">{review.is_visible ? "Visible in the shop" : "Private"}</p>
      <Link href={`/admin/orders/${review.order_id}`} className="text-link">View order and product comments</Link>
      {review.rating != null && <ActionForm action={setReviewVisibility} submitLabel={review.is_visible ? "Hide review" : "Show review"} confirm={review.is_visible ? "Hide this review from the public page?" : "Show this review, rating and attached photos publicly? Customer details and product comments stay private."}>
        <input type="hidden" name="review_id" value={review.id} /><input type="hidden" name="visible" value={review.is_visible ? "false" : "true"} />
      </ActionForm>}
    </article>)}</div>{!reviews.length && <p className="muted">No reviews yet.</p>}
  </>;
}
