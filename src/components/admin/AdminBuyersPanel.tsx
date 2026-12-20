import { Plus, Search, UserCheck, UserX, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Buyer, DeploymentRecord } from '../../../lib/types';
import type { ActionResult } from '../../lib/controlStore';
import { formatBdt, formatRelativeDate } from '../StatusText';

interface AdminBuyersPanelProps {
  buyers: Buyer[];
  deployments: DeploymentRecord[];
  onAddBuyer: (input: { full_name: string; email: string; phone: string }) => ActionResult;
  onToggleBuyerActive: (buyerId: string) => void;
}

export function AdminBuyersPanel({
  buyers,
  deployments,
  onAddBuyer,
  onToggleBuyerActive,
}: AdminBuyersPanelProps) {
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);

  const filtered = buyers.filter((b) => {
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      b.full_name.toLowerCase().includes(q) ||
      b.email.toLowerCase().includes(q) ||
      (b.phone ?? '').toLowerCase().includes(q)
    );
  });

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = onAddBuyer({ full_name: fullName, email, phone });
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setShowAdd(false);
    setFullName('');
    setEmail('');
    setPhone('');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-xs">
          <Search
            className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search buyer name, email, or phone"
            aria-label="Search buyers"
            className="w-full h-10 pl-10 pr-3 rounded-xl bg-[#0B0E17] border border-white/[0.1] text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <button
          type="button"
          onClick={() => {
            setError(null);
            setShowAdd(true);
          }}
          className="awd-btn-primary h-10 px-4 rounded-lg text-xs sm:text-sm font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add Buyer
        </button>
      </div>

      <div className="awd-surface rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] bg-white/[0.02] text-xs font-medium text-slate-400">
                <th className="py-3.5 px-4 whitespace-nowrap">Buyer Account</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Phone</th>
                <th className="py-3.5 px-4 whitespace-nowrap text-right">Sites</th>
                <th className="py-3.5 px-4 whitespace-nowrap text-right">Verified Spend</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Joined</th>
                <th className="py-3.5 px-4 whitespace-nowrap">Status</th>
                <th className="py-3.5 px-4 whitespace-nowrap text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 px-4 text-center text-sm text-slate-400">
                    No buyer accounts match your search.
                  </td>
                </tr>
              ) : (
                filtered.map((buyer) => {
                  const owned = deployments.filter((d) => d.buyer_id === buyer.id);
                  const liveOwned = owned.filter((d) => d.status === 'live').length;
                  const spend = owned
                    .filter((d) => d.payment_verified_at && d.status !== 'cancelled_ns_expired')
                    .reduce((sum, d) => sum + d.amount_bdt, 0);

                  return (
                    <tr key={buyer.id} className="hover:bg-white/[0.025] transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-white whitespace-nowrap">
                          {buyer.full_name}
                        </div>
                        <div className="font-mono text-xs text-slate-400 whitespace-nowrap">
                          {buyer.email}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-300 whitespace-nowrap">
                        {buyer.phone ?? '—'}
                      </td>
                      <td className="py-3.5 px-4 text-right text-xs tabular-nums whitespace-nowrap">
                        <span className="text-white font-medium">{liveOwned} live</span>
                        <span className="text-slate-500"> / {owned.length} total</span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs font-medium text-emerald-300 tabular-nums whitespace-nowrap">
                        {formatBdt(spend)}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-400 tabular-nums whitespace-nowrap">
                        {formatRelativeDate(buyer.created_at)}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        <span
                          className={
                            buyer.is_active
                              ? 'text-emerald-400 font-medium'
                              : 'text-rose-400 font-medium'
                          }
                        >
                          {buyer.is_active ? 'Active' : 'Suspended'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onToggleBuyerActive(buyer.id)}
                          className={`h-8 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                            buyer.is_active
                              ? 'border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300'
                              : 'border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300'
                          }`}
                        >
                          {buyer.is_active ? (
                            <>
                              <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                              Suspend
                            </>
                          ) : (
                            <>
                              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              Activate
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showAdd && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-buyer-title"
        >
          <div className="w-full sm:max-w-md awd-surface rounded-t-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <h2 id="add-buyer-title" className="text-base font-semibold text-white">
                Add buyer account
              </h2>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                aria-label="Close add buyer dialog"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-4">
              <div>
                <label htmlFor="buyer-full-name" className="block text-xs font-medium text-slate-300 mb-1">
                  Full name
                </label>
                <input
                  id="buyer-full-name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Sadia Rahman"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label htmlFor="buyer-email" className="block text-xs font-medium text-slate-300 mb-1">
                  Email address
                </label>
                <input
                  id="buyer-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="sadia@brandshop.bd"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label htmlFor="buyer-phone" className="block text-xs font-medium text-slate-300 mb-1">
                  Mobile number (bKash / Nagad / Rocket)
                </label>
                <input
                  id="buyer-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="017XXXXXXXX"
                  className="w-full h-10 px-3 rounded-lg bg-[#06080f] border border-white/[0.12] text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {error && (
                <p role="alert" className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/30 rounded-lg px-3 py-2">
                  {error}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="h-10 px-4 rounded-lg border border-white/[0.12] text-xs font-medium text-slate-300 hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="awd-btn-primary h-10 px-4 rounded-lg text-xs font-medium text-white"
                >
                  Create Buyer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
