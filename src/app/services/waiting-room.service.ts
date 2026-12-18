import { Injectable, signal } from '@angular/core';
import { lastValueFrom } from 'rxjs';
import { ApiService } from './api.service';
import { ServerTimeService } from './server-time.service';

export interface AdmissionContext {
  facilityKey: string;
  dateKey: string;
  tokenExpiry: number;
  admittedAt: number;
}

@Injectable({ providedIn: 'root' })
export class WaitingRoomService {
  private readonly STORAGE_KEY = 'wr_admission';
  // Claim times (device ms) written by waitingroom.js after each successful claim.
  private readonly CLAIMS_KEY = 'wr_claims';
  private readonly LOOP_CLAIMS = 3;
  private readonly LOOP_WINDOW_MS = 60 * 1000;

  /** True when a Mode 2 (site-wide) queue is currently active. */
  public mode2Active = signal<boolean>(false);

  constructor(private apiService: ApiService, private serverTime: ServerTimeService) {}

  /** Called once at app startup to hydrate the mode2Active signal. */
  async loadMode2Status(): Promise<void> {
    try {
      const res: any = await lastValueFrom(
        this.apiService.get('waiting-room/mode2/status', {})
      );
      this.mode2Active.set(res?.data?.active === true);
    } catch {
      // Fail open — if the status check errors, don't block the whole app.
      this.mode2Active.set(false);
    }
  }

  getAdmission(): AdmissionContext | null {
    try {
      const stored = sessionStorage.getItem(this.STORAGE_KEY);
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  }

  hasValidAdmission(facilityKey: string, dateKey: string): boolean {
    const admission = this.getAdmission();
    if (!admission) return false;
    const matches = admission.facilityKey === 'MODE2#global#1' ||
      (admission.facilityKey === facilityKey && admission.dateKey === dateKey);
    if (!matches) return false;
    // Repeated claims mean this check is looping; the booking API still verifies the admission cookie.
    return !this.isExpired(admission) || this.recentClaimCount() >= this.LOOP_CLAIMS;
  }

  /** tokenExpiry is in server seconds, so compare on server time, not the device clock. */
  isExpired(admission: Pick<AdmissionContext, 'tokenExpiry'>): boolean {
    return admission.tokenExpiry <= Math.floor(this.serverTime.now().toMillis() / 1000);
  }

  private recentClaimCount(): number {
    try {
      const claims: unknown = JSON.parse(sessionStorage.getItem(this.CLAIMS_KEY) || '[]');
      const now = Date.now();
      return Array.isArray(claims)
        ? claims.filter(t => typeof t === 'number' && now - t < this.LOOP_WINDOW_MS).length
        : 0;
    } catch {
      return 0;
    }
  }

  clearAdmission(): void {
    sessionStorage.removeItem(this.STORAGE_KEY);
  }

  async sendHeartbeat(): Promise<void> {
    try {
      const res: any = await lastValueFrom(
        this.apiService.post('waiting-room/heartbeat', {}, {})
      );
      const newExpiry = res?.data?.tokenExpiry;
      if (newExpiry) {
        const admission = this.getAdmission();
        if (admission) {
          sessionStorage.setItem(this.STORAGE_KEY, JSON.stringify({ ...admission, tokenExpiry: newExpiry }));
        }
      }
    } catch (err) {
      console.warn('Waiting room heartbeat failed:', err);
    }
  }

  buildWaitingRoomUrl(collectionId: string, activityType: string, activityId: string, startDate: string, returnUrl: string, facilityName?: string): string {
    const p: Record<string, string> = { collectionId, activityType, activityId, startDate, returnUrl };
    if (facilityName) p['facilityName'] = facilityName;
    // Resolve against <base href> so this works at / and path-mounted (/dayuse/).
    return new URL(`waitingroom.html?${new URLSearchParams(p).toString()}`, document.baseURI).toString();
  }
}
