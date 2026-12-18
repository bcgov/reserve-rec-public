import { Injectable, Injector, inject } from '@angular/core';
import { CartItemRef, WaitingRoomHost, provideWaitingRoom } from '@digitalspace/reserve-rec-shared/waiting-room';
import { Observable } from 'rxjs';
import { Constants } from '../constants';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { CartService } from './cart.service';
import { ConfigService } from './config.service';
import { LoadingService } from './loading.service';

/** Day use's API, sign-in, cart and loading overlay, as the shared waiting room needs them. */
@Injectable()
export class DayUseWaitingRoomHost implements WaitingRoomHost {
  private apiService = inject(ApiService);
  private authService = inject(AuthService);
  private configService = inject(ConfigService);
  private loadingService = inject(LoadingService);
  // Looked up on use: CartService injects WaitingRoomService, which can ask for this host while CartService is being built.
  private injector = inject(Injector);

  get(path: string, params: object): Observable<unknown> {
    return this.apiService.get(path, params);
  }

  post(path: string, body: object): Observable<unknown> {
    return this.apiService.post(path, body);
  }

  signedIn(): boolean {
    return !!this.authService.getCurrentUser();
  }

  waitingRoomCartItem(): CartItemRef | undefined {
    return this.injector.get(CartService).items().find(item => item.waitingRoomActive);
  }

  cognitoClientId(): string | undefined {
    return this.configService.config?.['PUBLIC_USER_POOL_CLIENT_ID'] || undefined;
  }

  showRedirectOverlay(): () => void {
    this.loadingService.addToFetchList(Constants.dataIds.WAITING_ROOM_REDIRECT);
    return () => this.loadingService.removeFromFetchList(Constants.dataIds.WAITING_ROOM_REDIRECT);
  }
}

export const provideDayUseWaitingRoom = () =>
  provideWaitingRoom({ offering: 'dayuse', host: DayUseWaitingRoomHost });
