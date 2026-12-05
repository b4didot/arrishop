import Link from "@/components/app-link";
import { Croissant, UserRound, LayoutDashboard, LogOut } from "lucide-react";
import { getViewer } from "@/lib/auth";
import { CartLink } from "@/components/cart-link";
import { NotificationBell } from "@/components/notification-bell";
import { signOut } from "@/app/actions";
import { PendingForm } from "@/components/pending-form";

export async function Header() {
  const { user, admin, cartCount } = await getViewer();
  return <>
    <div className="announcement"><span>A little something sweet, just for you</span><Croissant size={13} /><span>Baked with love</span></div>
    <header className="site-header"><div className="header-inner">
      <Link href="/" className="brand" aria-label="Arrie Store home"><span className="brand-flower"><Croissant size={31} strokeWidth={1.6} /></span><span>arrie<span className="brand-dot">.</span><small>STORE</small></span></Link>
      <nav className="main-nav" aria-label="Main navigation"><Link href="/#shop">Shop</Link><Link href="/reviews">Reviews</Link>{user && <Link href="/orders">My Orders</Link>}</nav>
      <div className="header-actions">{user && <NotificationBell admin={admin} />}{admin && <Link href="/admin" className="icon-link" aria-label="Admin dashboard"><LayoutDashboard size={20} /><span className="desktop-label">Admin</span></Link>}
        <Link href={user ? "/account" : "/login"} className="icon-link"><UserRound size={20} /><span className="desktop-label">{user ? "Account" : "Log in"}</span></Link>
        {user && <PendingForm action={signOut}><button className="icon-link" type="submit" aria-label="Log out"><LogOut size={18} /></button></PendingForm>}
      </div>
    </div></header>
    <CartLink initialCount={cartCount} />
  </>;
}
