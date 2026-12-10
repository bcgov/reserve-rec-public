import { Injectable, signal, computed, effect, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { BookingService, HoldLimits } from './booking.service';
import { BookingUtils } from '../utils/booking-utils';
import { DateTime } from 'luxon';

export interface CartItem {
  id: string;
  geozoneName: string;
  activityId: string;
  activityName: string;
  productName?: string;
  collectionId: string;
  activityType: string;
  activitySubType?: string;
  productId?: string;
  quantity?: number;
  dateRange: [string, string];
  startDate: string;
  endDate: string;
  equipmentInformation?: string;
  smsOptIn?: boolean;
  namedOccupant: {
    firstName: string;
    lastName: string;
  };
  occupants: {
    totalAdult: number;
    totalSenior: number;
    totalYouth: number;
    totalChild: number;
  };
  feeInformation: {
    registrationFees: number;
    transactionFees: number;
    tax: number;
    total: number;
  };
  detailsStepCompleted: boolean;
  visitorDetailsStepCompleted: boolean;
  equipmentStepCompleted: boolean;
  paymentStepCompleted: boolean;
  areAllStepsCompleted: boolean;
  entryPoint?: { pk: string; sk: string };
  exitPoint?: { pk: string; sk: string };
  checkInAnchor?: string | number;
  checkOutAnchor?: string | number;
  waitingRoomActive?: boolean;
  bookingId?: string; // Booking created immediately when user clicks "book"
  sessionId?: string; // Session ID from initial booking creation
  sessionInitTime?: number;
  sessionExpiry?: number;
  holdLimits?: HoldLimits; // Absent means no limit applies
  waiver?: {
    waiverAccepted: boolean;
    waiverVersion: string;
    acceptedAt: string;
  };
  facilityName: string;
  facilityId?: number;
  vehicleInformation: [
    {
      licensePlate: string,
      licensePlateRegistrationRegion: string,
    }
  ]
}

// Extra confirm-dialog lines for an action that cancels the item's hold.
export function holdReleaseNotes(item: CartItem | undefined): string[] {
  if (!item?.bookingId) return [];
  const notes = ['Someone else may book these passes after they leave your cart.'];
  if (item.holdLimits?.freeRemovalsLeft === 0) {
    const date = DateTime.fromISO(item.startDate);
    const day = date.isValid ? date.toFormat('LLLL d') : 'this date';
    notes.unshift(`You will have to wait before you can book this pass for ${day} again.`);
  }
  return notes;
}

@Injectable({
  providedIn: 'root'
})
export class CartService {
  // The cart is keyed by Cognito sub in localStorage so two accounts sharing
  // a browser session never see each other's items. Anonymous users get a
  // synthetic 'anon' slot. (Ref bcgov/reserve-rec-public#503.)
  private static readonly STORAGE_KEY_PREFIX = 'bcparks-cart::';
  private static readonly LEGACY_STORAGE_KEY = 'bcparks-cart';

  private authService = inject(AuthService);
  private bookingService = inject(BookingService);
  private cartItems = signal<CartItem[]>([]);
  public cartTimerIsActive = signal(true);

  // `undefined` sentinel so the first effect run is not mistaken for "no
  // change" when the auth user signal starts at null. After the first run
  // this holds the actual sub (or null for anon) and subsequent same-user
  // ticks short-circuit normally.
  private currentSub: string | null | undefined = undefined;

  // Public readonly signals
  readonly items = this.cartItems.asReadonly();
  readonly itemCount = computed(() => this.cartItems().length);

  constructor() {
    // Initial load + react to user changes (sign-in, sign-out, refresh).
    // The effect runs once with whatever the user signal currently holds,
    // then again whenever it changes.
    effect(() => {
      const sub = this.authService.user()?.sub ?? null;
      if (sub === this.currentSub) {
        return;
      }
      this.currentSub = sub;
      this.cartItems.set(this.loadCartFromStorage());
    });

    window.addEventListener('storage', (event: StorageEvent) => {
      if (event.key === null || event.key === this.storageKey()) {
        this.cartItems.set(this.loadCartFromStorage());
      }
    });
  }

  getCartTimerIsActive() {
    return this.cartTimerIsActive();
  }

  // The cart is single-item: a new add replaces whatever was there. The reservation
  // flow only ever consumes cartItems[0], and there's no UI to pick from a list of
  // pending bookings. Callers that want to warn the user before clobbering an existing
  // item should call confirmReplaceIfNeeded() first.
  addToCart(item: CartItem): void {
    const itemWithId = { ...this.normalizeCartItem(item), id: this.generateId() };
    const newItems = [itemWithId];
    this.cartItems.set(newItems);
    this.saveCartToStorage(newItems);
  }

  // Bookings are created on the API the moment an item enters the cart, so an
  // item replaced in the cart must release its hold too. Dropping it locally
  // only leaves an in-progress booking behind, and the API then refuses to book
  // the same pass/date again ("You already have an in progress booking for this
  // pass on ..."). Callers must release BEFORE creating the replacement
  // booking, otherwise the stale hold blocks the new one. removeFromCart does
  // not release; every cart path that drops a held item calls this as well.
  // (Ref bcgov/reserve-rec-public#650.)
  async releaseCartItem(item: CartItem | undefined): Promise<void> {
    if (!item?.bookingId) return;
    try {
      const booking = await this.bookingService.fetchBooking(item.bookingId);
      if (booking && !BookingUtils.isInProgress(booking)) {
        if (BookingUtils.getStatus(booking) === 'confirmed') {
          this.bookingService.notifyAlreadyConfirmed();
        }
        return;
      }
      await this.bookingService.removeBooking(item.bookingId, { quiet: true });
    } catch (error) {
      console.warn('Failed to cancel booking for discarded cart item:', error);
    }
  }

  removeFromCart(itemId: string): void {
    this.cartItems.update(items => {
      const newItems = items.filter(item => item.id !== itemId);
      this.saveCartToStorage(newItems);
      return newItems;
    });
  }

  clearCart(): void {
    this.cartItems.set([]);
    this.saveCartToStorage([]);
  }

  private generateId(): string {
    return Date.now().toString() + Math.random().toString(36).substr(2, 9);
  }

  private storageKey(): string {
    const sub = this.authService.user()?.sub;
    return `${CartService.STORAGE_KEY_PREFIX}${sub ?? 'anon'}`;
  }

  private loadCartFromStorage(): CartItem[] {
    try {
      let stored = localStorage.getItem(this.storageKey());
      if (!stored) {
        // One-time migration: if a legacy unscoped cart exists and this is
        // the first sub-scoped load, adopt it for the current user. Then
        // remove the legacy key so future users on this browser don't
        // inherit it. Without this, the user's existing cart silently
        // disappears on first deploy.
        const legacy = localStorage.getItem(CartService.LEGACY_STORAGE_KEY);
        if (legacy) {
          localStorage.removeItem(CartService.LEGACY_STORAGE_KEY);
          localStorage.setItem(this.storageKey(), legacy);
          stored = legacy;
        }
      }
      if (!stored) return [];
      const items: CartItem[] = JSON.parse(stored);
      // Clear stale waitingRoomActive flags on load unless there is a matching
      // active admission in sessionStorage. This prevents the WaitingRoomGuard
      // from misfiring on items left over from a previous session.
      const admission = this.getStoredAdmission();
      return items.map(item => {
        const normalizedItem = this.normalizeCartItem(item);
        if (!normalizedItem.waitingRoomActive) return normalizedItem;
        const facilityKey = `${normalizedItem.collectionId}#${normalizedItem.activityType}#${normalizedItem.activityId}`;
        const now = Math.floor(Date.now() / 1000);
        if (
          admission &&
          admission.facilityKey === facilityKey &&
          admission.dateKey === normalizedItem.startDate &&
          admission.tokenExpiry > now
        ) {
          return normalizedItem; // valid admission — keep the flag
        }
        return { ...normalizedItem, waitingRoomActive: false }; // stale — clear it
      });
    } catch (error) {
      console.log(error);
      return [];
    }
  }

  private getStoredAdmission(): { facilityKey: string; dateKey: string; tokenExpiry: number } | null {
    try {
      const stored = sessionStorage.getItem('wr_admission');
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  }

  private saveCartToStorage(items: CartItem[]): void {
    try {
      localStorage.setItem(this.storageKey(), JSON.stringify(items));
    } catch (error) {
      console.warn('Failed to save cart to storage:', error);
    }
  }

  // Checking for feeInformation on an item in the cart, and replacing if
  // any fee items are missing (stopgap until feePolicy is implemented fully)
  private normalizeCartItem(item: CartItem): CartItem {
    const feeInformation = item.feeInformation;
    return {
      ...item,
      feeInformation: {
        registrationFees: feeInformation?.registrationFees ?? 0,
        transactionFees: feeInformation?.transactionFees ?? 0,
        tax: feeInformation?.tax ?? 0,
        total: feeInformation?.total ?? 0,
      },
    };
  }

   updateCartItem(itemId: string, updatedItem: CartItem): void {
    this.cartItems.update(items => {
      const newItems = items.map(item =>
        item.id === itemId ? this.normalizeCartItem({ ...item, ...updatedItem }) : item
      );
      this.saveCartToStorage(newItems);
      return newItems;
    });
  }

}
