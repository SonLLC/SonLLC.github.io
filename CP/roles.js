export const ACCOUNT_APP = {
  '1': 'SonPay', '2': 'SonGrowth', '3': 'SonAI', '4': 'SonData', '5': 'SonHealth', '6': 'SonLearn', '7': 'SonMarket', '8': 'SonLink',
  '01': 'SonBotics', '02': 'SonTel', '03': 'SonLabs', '04': 'SonSecure', '05': 'SonBioTech', '06': 'SonStudios', '07': 'SonCloud', '08': 'SonLogix',
};
export const APP_ACCOUNT = Object.fromEntries(Object.entries(ACCOUNT_APP).map(([k, v]) => [v, k]));
export const ALL_APP_IDS = Object.values(ACCOUNT_APP);

export const GENERIC_PERMS = [
  { id: 'view', label: 'View platform data' },
  { id: 'edit_profile', label: 'Edit public profile, status and download links' },
  { id: 'edit_settings', label: 'Edit app settings (update gate, notice, registration, maintenance)' },
  { id: 'manage_services', label: 'Manage services list and statuses' },
  { id: 'manage_items', label: 'Manage work items (tasks, issues, notes)' },
];
