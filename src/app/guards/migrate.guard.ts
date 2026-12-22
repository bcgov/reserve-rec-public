import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { isMigrationId, pendingMigrationId } from '../migrate/migration.utils';

// /migrate serves two users: one whose BCSC sign-in was refused (migration ID in
// navigation state), and one signed in to the Email and password account that owns
// a pending migration (Step 2, Check your email).
export const migrateGuard: CanActivateFn = async () => {
  const router = inject(Router);
  const authService = inject(AuthService);

  // Check router navigation state first, fallback to history state
  const navState = router.currentNavigation()?.extras?.state || window.history.state;
  if (isMigrationId(navState?.['migrateId'])) {
    return true;
  }

  // The user signal only knows about sign-ins made in this tab
  if (!authService.user()) {
    await authService.checkIfSignedIn();
    // Same follow-up as app start: swap in the access token the API expects.
    if (authService.user()) {
      await authService.setRefresh();
    }
  }
  if (pendingMigrationId(authService.user())) {
    return true;
  }

  // Redirect back to home and block route activation
  return router.createUrlTree(['/']);
};
