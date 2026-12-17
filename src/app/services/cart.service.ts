import { Injectable, signal, computed, effect, inject } from '@angular/core';
import { AuthService } from './auth.service';
import { BookingService, HoldLimits } from './booking.service';
import { WaitingRoomService } from './waiting-room.service';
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
  // Keyed by Cognito sub so two accounts sharing a browser never see each other's items.
  // Signed out, the key is 'anon', which stays empty since adding to the cart needs a login.
  private static readonly STORAGE_KEY_PREFIX = 'bcparks-cart::';
  private static readonly LEGACY_STORAGE_KEY = 'bcparks-cart';

  private authService = inject(AuthService);
  private bookingService = inject(BookingService);
  private waitingRoomService = inject(WaitingRoomService);
  private cartItems = signal<CartItem[]>([]);
  public cartTimerIsActive = signal(true);

  // `undefined` until the first effect run, so a user signal that starts at null still
  // counts as a change and loads the cart.
  private currentSub: string | null | undefined = undefined;

  // Public readonly signals
  readonly items = this.cartItems.asReadonly();
  readonly itemCount = computed(() => this.cartItems().length);

  constructor() {
    // Loads the cart once, then again on every sign-in, sign-out or refresh.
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

  // Single-item cart: an add replaces the current item, as the flow only reads cartItems[0].
  // Call confirmReplaceIfNeeded() first to warn before replacing.
  addToCart(item: CartItem): void {
    const itemWithId = { ...this.normalizeCartItem(item), id: this.generateId() };
    const newItems = [itemWithId];
    this.cartItems.set(newItems);
    this.saveCartToStorage(newItems);
  }

  // A cart item holds an API booking, and a stale hold makes the API refuse the same pass and date.
  // Release before creating the replacement booking; removeFromCart does not release.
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
        // Adopt a legacy unscoped cart once, then remove it so later users of this browser
        // don't inherit it.
        const legacy = localStorage.getItem(CartService.LEGACY_STORAGE_KEY);
        if (legacy) {
          localStorage.removeItem(CartService.LEGACY_STORAGE_KEY);
          localStorage.setItem(this.storageKey(), legacy);
          stored = legacy;
        }
      }
      if (!stored) return [];
      const items: CartItem[] = JSON.parse(stored);
      // Drop waitingRoomActive flags with no matching live admission so the guard
      // does not misfire on items left from an earlier session.
      const admission = this.waitingRoomService.getAdmission();
      return items.map(item => {
        const normalizedItem = this.normalizeCartItem(item);
        if (!normalizedItem.waitingRoomActive) return normalizedItem;
        const facilityKey = `${normalizedItem.collectionId}#${normalizedItem.activityType}#${normalizedItem.activityId}`;
        if (
          admission &&
          admission.facilityKey === facilityKey &&
          admission.dateKey === normalizedItem.startDate &&
          !this.waitingRoomService.isExpired(admission)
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
