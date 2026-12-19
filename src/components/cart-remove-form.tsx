"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { updateCart } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/components/action-form";

export function CartRemoveForm({ productId, variantKey, title, quantity }: { productId: string; variantKey: string; title: string; quantity: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);
  return <>
    <button type="button" className="icon-link small" onClick={() => setOpen(true)}><Trash2 size={13} />Remove all</button>
    <dialog ref={dialog} className="confirm-dialog" aria-labelledby={titleId} onCancel={() => setOpen(false)} onClose={() => setOpen(false)}>
      <h2 id={titleId}>Remove all of this item?</h2>
      <p>{quantity > 1 ? `This will remove all ${quantity} of ${title} from your cart.` : `This will remove ${title} from your cart.`}</p>
      <ActionForm action={updateCart} className="confirm-dialog-form">
        <input type="hidden" name="product_id" value={productId} />
        <input type="hidden" name="variant_key" value={variantKey} />
        <input type="hidden" name="quantity" value="0" />
        <div className="confirm-dialog-actions">
          <button type="button" className="button button-soft" onClick={() => setOpen(false)}>Keep in cart</button>
          <SubmitButton className="button button-danger">Remove all</SubmitButton>
        </div>
      </ActionForm>
    </dialog>
  </>;
}
