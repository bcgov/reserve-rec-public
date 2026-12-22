import { TestBed } from '@angular/core/testing';
import { CartTimerComponent } from './cart-timer.component';
import { CartService } from '../../services/cart.service';
import { ServerTimeService } from '@digitalspace/reserve-rec-shared/waiting-room';

describe('CartTimerComponent', () => {
  it('displays the remaining time without owning expiry handling', () => {
    const now = 1_800_000_000_000;
    spyOn(Date, 'now').and.returnValue(now);
    const cartService = {
      items: () => [{ sessionExpiry: now + 90_000 }], // 1m30s in the future
      getCartTimerIsActive: () => true,
    };
    const component = new CartTimerComponent(cartService as CartService, TestBed.inject(ServerTimeService));

    component.ngOnInit();

    expect(component.displayTimer()).toBe('1:30'); // 90_000 in the future
    expect(component.visible()).toBeTrue();
    component.ngOnDestroy();
  });

  it('hides the countdown when the cart item is gone', () => {
    const cartService = {
      items: () => [],
      getCartTimerIsActive: () => true,
    };
    const component = new CartTimerComponent(cartService as CartService, TestBed.inject(ServerTimeService));

    component.ngOnInit();

    expect(component.displayTimer()).toBe('');
    expect(component.visible()).toBeFalse();
    component.ngOnDestroy();
  });

  it('hides the countdown when the expiry value is invalid', () => {
    const cartService = {
      items: () => [{ sessionExpiry: Number.NaN }],
      getCartTimerIsActive: () => true,
    };
    const component = new CartTimerComponent(cartService as CartService, TestBed.inject(ServerTimeService));

    component.ngOnInit();

    expect(component.displayTimer()).toBe('');
    expect(component.visible()).toBeFalse();
    component.ngOnDestroy();
  });

  it('counts down on server time when the device clock is fast', () => {
    const serverNow = 1_800_000_000_000;
    const serverTime = TestBed.inject(ServerTimeService);
    spyOn(Date, 'now').and.returnValue(serverNow + 15 * 60_000);
    serverTime.record({ serverTime: serverNow });
    const cartService = {
      items: () => [{ sessionExpiry: serverNow + 90_000 }],
      getCartTimerIsActive: () => true,
    };
    const component = new CartTimerComponent(cartService as CartService, serverTime);

    component.ngOnInit();

    expect(component.displayTimer()).toBe('1:30');
    component.ngOnDestroy();
  });
});
