// Shared by Auth validation and setup templates. Registry grants still apply;
// merely knowing a scope never authorizes a caller to request it.
export const reservationScopes = ['reserve:stock', 'commit:stock', 'release:stock'] as const;
export const orderClientScopes = ['read:catalog', ...reservationScopes] as const;
