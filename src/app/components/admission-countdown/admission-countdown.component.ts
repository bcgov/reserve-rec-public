import { Component, OnInit, OnDestroy } from '@angular/core';

import { WaitingRoomService } from '../../services/waiting-room.service';

// No visible output: the cart timer is the only checkout timer (#1049).
// This keeps the waiting-room admission alive and clears it once expired.
@Component({
  selector: 'app-admission-countdown',
  standalone: true,
  imports: [],
  template: ''
})
export class AdmissionCountdownComponent implements OnInit, OnDestroy {
  private tickInterval: any;
  private heartbeatInterval: any;

  constructor(private waitingRoomService: WaitingRoomService) {}

  ngOnInit(): void {
    const admission = this.waitingRoomService.getAdmission();
    if (!admission) return;
    // Already expired at init time — just clean up
    if (this.waitingRoomService.isExpired(admission)) {
      this.waitingRoomService.clearAdmission();
      return;
    }
    this.tickInterval = setInterval(() => this.tick(), 1000);
    // Send heartbeat every 5 minutes to keep admission alive
    this.heartbeatInterval = setInterval(() => this.waitingRoomService.sendHeartbeat(), 5 * 60 * 1000);
  }

  ngOnDestroy(): void {
    clearInterval(this.tickInterval);
    clearInterval(this.heartbeatInterval);
  }

  private tick(): void {
    const admission = this.waitingRoomService.getAdmission();
    if (!admission) return;
    if (this.waitingRoomService.isExpired(admission)) {
      this.waitingRoomService.clearAdmission();
      clearInterval(this.tickInterval);
      clearInterval(this.heartbeatInterval);
    }
  }
}
