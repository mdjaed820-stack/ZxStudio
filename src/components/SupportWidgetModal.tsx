import {
  ExternalLink,
  Headphones,
  LifeBuoy,
  Mail,
  MessageCircle,
  Send,
  X,
} from 'lucide-react';
import { resolveSafeSupportChannels, type SystemSettings } from '../../lib/types';
import { useI18n } from '../lib/i18n';

interface SupportWidgetModalProps {
  open: boolean;
  showFloatingButton: boolean;
  settings: SystemSettings;
  onOpen: () => void;
  onClose: () => void;
}

export function SupportWidgetModal({
  open,
  showFloatingButton,
  settings,
  onOpen,
  onClose,
}: SupportWidgetModalProps) {
  const { t } = useI18n();
  const channels = resolveSafeSupportChannels(settings);
  const brandName = settings.site_name || 'Auto Web Delivery';
  const hasAnyChannel = Boolean(
    channels.telegramHref || channels.whatsappHref || channels.emailHref
  );

  return (
    <>
      {/* Ultra-compact floating Support pill (icon-only on mobile, clears Dock & hero buttons) */}
      {showFloatingButton && (
        <button
          type="button"
          onClick={onOpen}
          aria-label={t('nav.support', 'Support')}
          title={t('nav.support', 'Support')}
          className="zx-floating-support fixed bottom-24 right-4 mb-[env(safe-area-inset-bottom)] md:bottom-6 md:right-6 md:mb-0 z-40 p-2.5 sm:h-10 sm:px-3.5 sm:py-0 rounded-full bg-[#0f1324]/85 hover:bg-indigo-600/95 border border-indigo-400/35 text-slate-100 hover:text-white shadow-[0_10px_28px_rgba(0,0,0,0.55),0_0_16px_rgba(99,102,241,0.22)] backdrop-blur-md inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-all duration-200 hover:-translate-y-0.5 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
        >
          <Headphones className="h-4 w-4 text-indigo-300 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">{t('nav.support', 'Support')}</span>
        </button>
      )}

      {/* Support Channels Modal */}
      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="support-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <div className="relative z-[110] w-full sm:max-w-md awd-surface rounded-t-2xl sm:rounded-2xl overflow-hidden max-h-[90dvh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.08]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-9 w-9 rounded-xl bg-indigo-500/15 border border-indigo-400/30 flex items-center justify-center text-indigo-300 shrink-0">
                  <LifeBuoy className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 id="support-modal-title" className="text-base font-semibold text-white truncate">
                    {t('support.title', '{brand} Support', { brand: brandName })}
                  </h2>
                  <p className="text-xs text-slate-400 truncate">
                    {t('support.subtitle', 'Fast help for orders, domains, and renewals')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('support.close', 'Close')}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              {!hasAnyChannel ? (
                <div className="rounded-xl bg-[#070910] border border-white/[0.08] p-4 text-center text-xs text-slate-400">
                  {t(
                    'support.noChannels',
                    'Support contact channels are currently being updated. Please check back shortly.'
                  )}
                </div>
              ) : (
                <>
                  {channels.telegramHref && (
                    <a
                      href={channels.telegramHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-center justify-between gap-3 rounded-xl bg-[#070910] hover:bg-sky-500/10 border border-white/[0.09] hover:border-sky-400/35 px-4 py-3.5 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-10 w-10 rounded-xl bg-sky-500/15 border border-sky-400/25 flex items-center justify-center text-sky-300 shrink-0">
                          <Send className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white">
                            {t('support.telegramTitle', 'Telegram Live Chat')}
                          </div>
                          <div className="text-xs text-slate-400 truncate">
                            {channels.telegramDisplay} · {t('support.fastestResponse', 'Fastest response')}
                          </div>
                        </div>
                      </div>
                      <ExternalLink
                        className="h-4 w-4 text-slate-500 group-hover:text-sky-300 shrink-0 transition-colors"
                        aria-hidden="true"
                      />
                    </a>
                  )}

                  {channels.whatsappHref && (
                    <a
                      href={channels.whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-center justify-between gap-3 rounded-xl bg-[#070910] hover:bg-emerald-500/10 border border-white/[0.09] hover:border-emerald-400/35 px-4 py-3.5 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-10 w-10 rounded-xl bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center text-emerald-300 shrink-0">
                          <MessageCircle className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white">
                            {t('support.whatsappTitle', 'WhatsApp Support')}
                          </div>
                          <div className="text-xs text-slate-400 truncate">
                            {t('support.whatsappSubtitle', '{display} · Direct messaging', {
                              display: channels.whatsappDisplay ?? '',
                            })}
                          </div>
                        </div>
                      </div>
                      <ExternalLink
                        className="h-4 w-4 text-slate-500 group-hover:text-emerald-300 shrink-0 transition-colors"
                        aria-hidden="true"
                      />
                    </a>
                  )}

                  {channels.emailHref && (
                    <a
                      href={channels.emailHref}
                      className="group flex items-center justify-between gap-3 rounded-xl bg-[#070910] hover:bg-indigo-500/10 border border-white/[0.09] hover:border-indigo-400/35 px-4 py-3.5 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-10 w-10 rounded-xl bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center text-indigo-300 shrink-0">
                          <Mail className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white">
                            {t('support.emailTitle', 'Email Support')}
                          </div>
                          <div className="text-xs text-slate-400 truncate">
                            {t('support.emailSubtitle', '{display} · Billing & account help', {
                              display: channels.emailDisplay ?? '',
                            })}
                          </div>
                        </div>
                      </div>
                      <ExternalLink
                        className="h-4 w-4 text-slate-500 group-hover:text-indigo-300 shrink-0 transition-colors"
                        aria-hidden="true"
                      />
                    </a>
                  )}
                </>
              )}

              <div className="pt-2 flex items-center justify-between text-[11px] text-slate-500">
                <span>{t('support.typicalReply', 'Typical reply under 15 minutes')}</span>
                <button
                  type="button"
                  onClick={onClose}
                  className="text-slate-300 hover:text-white font-medium"
                >
                  {t('support.close', 'Close')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
