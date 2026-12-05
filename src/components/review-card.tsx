import { dateTime } from "@/lib/format";
import type { SignedPhoto } from "@/types";

export function ReviewCard({ overall, rating, createdAt, photos }: { overall: string; rating: number | null; createdAt: string; photos: SignedPhoto[] }) {
  return <>
    {rating !== null && <p aria-label={`${rating} out of 5 stars`} className="review-stars">{"★".repeat(rating)}{"☆".repeat(5 - rating)}</p>}
    {overall && <p className="message-body">{overall}</p>}
    <p className="small muted">Verified purchase · <time dateTime={createdAt}>{dateTime(createdAt)}</time></p>
    <div className="content-photo-grid">{photos.map(photo => photo.url && <a key={photo.path} href={photo.url} target="_blank" rel="noopener noreferrer"><img src={photo.url} alt="Customer review photo" loading="lazy" referrerPolicy="no-referrer" /></a>)}</div>
  </>;
}
