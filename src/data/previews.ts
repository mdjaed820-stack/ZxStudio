/**
 * High-resolution 16:9 UI showcase preview paths for bundled web packages.
 * Any custom package created later uses a crisp dark architectural fallback.
 */

const PACKAGE_PREVIEWS: Record<string, string> = {
  proj_topup_buzz: '/src/assets/images/preview_topup_buzz_1797682176363.jpg',
  'topup-buzz': '/src/assets/images/preview_topup_buzz_1797682176363.jpg',
  proj_passdesk: '/src/assets/images/preview_digital_vault_1797682176697.jpg',
  passdesk: '/src/assets/images/preview_digital_vault_1797682176697.jpg',
  proj_boostgrid_smm: '/src/assets/images/preview_launch_folio_1797682178453.jpg',
  'boostgrid-smm': '/src/assets/images/preview_launch_folio_1797682178453.jpg',
  proj_takapulse_pay: '/src/assets/images/preview_takapulse_pay_1797743764714.jpg',
  'takapulse-pay': '/src/assets/images/preview_takapulse_pay_1797743764714.jpg',
  proj_telesync_cloud: '/src/assets/images/preview_telesync_cloud_1797743751917.jpg',
  'telesync-cloud': '/src/assets/images/preview_telesync_cloud_1797743751917.jpg',
  proj_task_bot: '/src/assets/images/preview_creator_hub_1797682180274.jpg',
  'task-bot': '/src/assets/images/preview_creator_hub_1797682180274.jpg',
};

export function getPackagePreviewImage(projectId: string, slug: string): string | null {
  return PACKAGE_PREVIEWS[projectId] ?? PACKAGE_PREVIEWS[slug] ?? null;
}
