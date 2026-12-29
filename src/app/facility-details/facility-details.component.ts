import { AfterViewInit, ChangeDetectorRef, Component, DestroyRef, EventEmitter, inject, NgZone, OnDestroy, OnInit, Output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { lastValueFrom } from 'rxjs';
import { DateTime } from 'luxon';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';
import { Title } from '@angular/platform-browser';
import { FormBuilder, FormsModule, ReactiveFormsModule, UntypedFormGroup } from '@angular/forms';
import { NgdsFormsModule } from '@digitalspace/ngds-forms';
import { ProductService } from '../services/product.service';
import { ProductDateService } from '../services/product-date.service';
import { InventoryPoolService } from '../services/inventory-pool.service';
import { LoadingService } from '../services/loading.service';
import { Constants } from '../constants';
import { CartService, CartItem, holdReleaseNotes } from '../services/cart.service';
import { ToastService, ToastTypes } from '../services/toast.service';
import { AuthService } from '../services/auth.service';
import { ServerTimeService, WAITING_ROOM_CONFIG, WaitingRoomService, mode2FacilityKey } from '@digitalspace/reserve-rec-shared/waiting-room';
import { ApiService } from '../services/api.service';
import { BreadcrumbComponent } from '../shared/breadcrumb/breadcrumb.component';
import { BsModalService } from 'ngx-bootstrap/modal';
import { ConfirmationModalComponent } from '../shared/components/confirmation-modal/confirmation-modal.component';
import { BookingService, parseHoldRetryAt } from '../services/booking.service';
import { AccountVerificationComponent } from '../shared/components/account-verification/account-verification.component';
import { HoldRetryNoticeComponent } from '../shared/components/hold-retry-notice/hold-retry-notice.component';
import { pageTitle } from '../page-title.strategy';
import { BookingUtils } from '../utils/booking-utils';

@Component({
  selector: 'app-facility-details',
  host: { class: 'h-100' },
  imports: [CommonModule, ReactiveFormsModule, FormsModule, NgdsFormsModule, BreadcrumbComponent, RouterLink, AccountVerificationComponent, HoldRetryNoticeComponent],
  templateUrl: './facility-details.component.html',
  styleUrls: ['./facility-details.component.scss']
})
export class FacilityDetailsComponent implements OnInit, AfterViewInit, OnDestroy {
  @Output() formValue: EventEmitter<any> = new EventEmitter<any>();
  public emailVerified = false;
  public emailVerificationLoaded = false;
  
  public form: UntypedFormGroup;
  public facilityOpen = true;
  public isLoggedIn = false;
  public passesAvailable = false;
  public passStatus: 'closed' | 'available' | 'not-required' | 'sold-out' | 'not-open-yet' | 'failed' | 'dates-load-failed' = 'available';
  // In park time, so a visitor in another zone is told 7:00 AM Pacific, not their local hour.
  public reservationOpensAt: DateTime | null = null;
  private windowTimer: any = null;
  public loadingProducts = false;
  public loadingDates = false;
  public loadingPasses = false;
  public isSubmitting = signal(false);
  
  public facility;
  public geozone;
  // The API answers a missing facility with 200 and a null body, so the resolver
  // hands this component null rather than failing the navigation. Render an
  // explicit error state instead of a page with nothing on it.
  public facilityLoadFailed = false;
  
  public activeSection = 'day-use-pass-notice';
  private sectionEls: HTMLElement[] = [];
  private readonly scrollEvents = ['scroll', 'resize'];

  public relatedActivities: any[] = [];
  public availableActivities: any = [];
  
  public availableProducts: any = [];

  public availableDates: any = {};
  // Distinguishes "the availability lookup failed" from "there genuinely are no passes" —
  // the two rendered identically, so an API outage looked like a sold-out facility.
  public datesLoadFailed = false;
  public inventoryPoolFailed = false;
  public startDate = DateTime.now().startOf('day');
  public endDate = this.startDate.plus({ days: 2 });

  public availableVisitorsAllowed: any[] = [];

  private selectedCollectionId: string;
  private selectedActivityType: string;
  private selectedActivityId: string;
  public selectedActivitySubType: string | null = null;
  private selectedActivityName: string;
  public selectedProductName: string;
  public passValidity: string | null = null;
  private selectedDateStr: string;
  private waitingRoomActive = false;
  // Set from a hold-create 429; applies only to the product and date it was returned for.
  private holdRetry: { key: string; retryAt: DateTime } | null = null;
  // Prevents race condition where old inventory pool requests complete after product or date change
  private pendingInventoryPoolRequestId = 0;

  private destroyRef = inject(DestroyRef);
  private cartService = inject(CartService);
  private toastService = inject(ToastService);
  private waitingRoomService = inject(WaitingRoomService);
  private mode2Key = mode2FacilityKey(inject(WAITING_ROOM_CONFIG).offering);
  private apiService = inject(ApiService);
  private inventoryPoolService = inject(InventoryPoolService);
  private loadingService = inject(LoadingService);
  private modalService = inject(BsModalService);
  private bookingService = inject(BookingService);
  private zone = inject(NgZone);
  private titleService = inject(Title);

  constructor(
    private route: ActivatedRoute,
    private fb: FormBuilder,
    private router: Router,
    private cdr: ChangeDetectorRef,
    private productService: ProductService,
    private productDateService: ProductDateService,
    private authService: AuthService,
    private serverTime: ServerTimeService,
  ) {
    this.facility = this.route.snapshot.data['facility'] ?? null;
    this.facilityLoadFailed = !this.facility;
    // Every other read here is optional-chained; this one was not, so a null
    // facility threw in the constructor and Angular rendered nothing at all.
    this.geozone = this.facility?.geozones?.[0] ?? null;
    if (!this.facility?.isOpen) this.facilityOpen = false;

    // If this facility has activities, add them to relatedActivities. The activity
    // is no longer user-selectable (#705) — it is resolved from the facility and
    // drives the product lookup below.
    this.relatedActivities = this.facility?.activities || []

    this.availableActivities = this.relatedActivities.map(activity => {
      return {
        display: activity?.displayName,
        value: `${activity?.pk}#${activity?.sk}`,
        meta: activity
      }
    });

  }

  async ngOnInit() {
    // Not in the constructor: the router's TitleStrategy runs after activation and would overwrite it.
    if (this.facility?.displayName) {
      this.titleService.setTitle(pageTitle(this.facility.displayName));
    }

    // Initialize the form first so the template can bind immediately
    this.initializeForm();

    // Track auth state separately from facilityOpen so the template can show
    // a "log in to book" prompt instead of the misleading "facility is closed"
    // alert (issue #465).
    this.isLoggedIn = !!this.authService.getCurrentUser();
    if (this.isLoggedIn) {
      await this.checkUserEmailVerification();
    }


    // Returning from the waiting room admits the user back to this page with their
    // prior selections in the query params (#259) — restore those instead of the
    // activity auto-select below.
    const qp = this.route.snapshot.queryParamMap;
    if (qp.get('activity')) {
      await this.restoreSelectionsFromQueryParams(qp);
      return;
    }

    // The Activity picker was removed (#705) — a facility-level day-use pass has
    // no meaningful choice to offer, so resolve the activity here and pre-load its
    // products. A facility can carry more than one, in no set order, and a new one
    // may not have passes yet (#1105), so use the first that has something to book.
    // A failed lookup stops here, so an error never swaps in another activity's passes.
    for (const { value: activity } of this.availableActivities) {
      // Set the control value without emitting so the valueChanges subscription doesn't fire a duplicate call
      this.form.get('selectedActivity').setValue(activity, { emitEvent: false });
      const loaded = await this.setFormProduct(activity);
      if (!loaded || this.availableProducts.length) break;
    }
  }

  private async restoreSelectionsFromQueryParams(qp: ParamMap) {
    const activity = qp.get('activity');
    this.form.get('selectedActivity').setValue(activity, { emitEvent: false });
    await this.setFormProduct(activity);

    const product = qp.get('product');
    if (!product) return;
    this.form.get('selectedProduct').setValue(product, { emitEvent: false });
    await this.loadProductDates(product);

    const date = qp.get('date');
    if (!date) return;
    this.form.get('selectedDate').setValue(date, { emitEvent: false });
    await this.loadPassesAvailable(date);

    // Inventory can move while the user waits, so only restore a count the
    // recomputed availability still offers — otherwise fail it here, not at booking.
    const visitors = qp.get('visitors');
    if (visitors && this.availableVisitorsAllowed.some(v => v.value === visitors)) {
      this.form.get('selectedVisitors').setValue(visitors, { emitEvent: false });
    }
  }

  private initializeForm() {
    this.form = this.fb.group({
      selectedActivity: [null, {
        updateOn: 'blur'
      }],
      selectedProduct: [null, {
        updateOn: 'blur'
      }],
      selectedDate: [null, {
        updateOn: 'blur'
      }],
      selectedVisitors: [null, {
        updateOn: 'blur'
      }]
    }, {
      validators: [
        // this.coordinatesWithinBoundsValidator,
        // this.displayNameValidator
      ]
    });

    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.formValue.emit(this.form);
      this.cdr.detectChanges();
    });

    // When the user chooses/changes the activity, we need to retrieve the products related
    this.form.get('selectedActivity').valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(async (activity) => {
      this.setFormProduct(activity);
    });
    
    // When the user chooses their product, we need to then retrieve the productDates
    this.setFormProductDates();

    // When the user selects their date, then we can provide the passes available
    this.setFormPassesAvailable();
  }

  /** Resolves to false when the products could not be loaded. */
  async setFormProduct(activity): Promise<boolean> {
    // When the user chooses/changes the activity, we need to retrieve the products related
    if (!activity) return false;
    
    const pk = activity.split('#')[0];
    const sk = activity.split('#')[1];
    const collectionId = pk.split('::')[1];
    const activityType = sk.split('::')[0];
    const activityId = sk.split('::')[1];

    this.selectedCollectionId = collectionId;
    this.selectedActivityType = activityType;
    this.selectedActivityId = activityId;
    const selectedActivity = this.availableActivities.find(a => a.value === activity);
    this.selectedActivityName = selectedActivity?.display || '';
    this.selectedActivitySubType = selectedActivity?.meta?.activitySubType ?? null;

    this.loadingProducts = true;
    this.availableProducts = [];
    this.passValidity = null;

    // The related product pk/sk is made up from the selected activity's pk/sk
    const response = await this.productService.getProductsByActivity(collectionId, activityType, activityId);
    const relatedProducts = response?.items || [];
    this.loadingProducts = false;

    // Populate the "Pass type" dropdown with each product
    this.availableProducts = relatedProducts
        .filter(product => product?.productId !== undefined && product?.productId !== null)
        .map(product => {
          return {
            display: product?.displayName,
            value: `${product?.pk}#${product?.productId}`
          }
        });
    return !!response;
  }

  setFormProductDates() {
    this.form.get('selectedProduct').valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((product) => {
      if (!product) return;
      this.selectedProductName = this.availableProducts.find(p => p.value === product)?.display || '';
      this.loadProductDates(product);
    });
  }

  private async loadProductDates(product: string) {
    const pk = product.split('#')[0];
    const selectedProductId = product.split('#')[1];
    const collectionId = pk.split('::')[1];
    const activityType = pk.split('::')[2];
    const activityId = pk.split('::')[3];
    const productId = selectedProductId || null;

    this.loadingDates = true;
    this.passValidity = null;
    this.passStatus = 'available'; // Reset these when product changges and clear the other fields. 
    this.inventoryPoolFailed = false;
    // Invalidate any pending inventory pool requests from the previous product
    this.pendingInventoryPoolRequestId++;
    this.form.get('selectedDate').setValue(null, { emitEvent: false });
    this.form.get('selectedVisitors').setValue(null, { emitEvent: false });

    // The productDates are found using the product's pk/sk and providing the available dates
    // which is between now and two days in the future
    const productDatesResult = await this.productDateService.getProductDates(
      collectionId,
      activityType,
      activityId,
      productId,
      DateTime.now().toISODate(),
      DateTime.now().plus({ days: 2 }).toISODate(),
      true
    );
    this.loadingDates = false;

    // The service returns null only when the request itself failed. Bail out here rather
    // than falling through to the empty-array path, which would report a sold-out facility.
    if (productDatesResult === null) {
      this.datesLoadFailed = true;
      this.passStatus = 'dates-load-failed';
      this.passesAvailable = false;
      this.availableDates = {};
      this.cdr.detectChanges();
      return;
    }
    this.datesLoadFailed = false;

    // API returns a plain array of ProductDates; fall back to `.items` for any legacy wrapped shape
    const dates = Array.isArray(productDatesResult) ? productDatesResult : (productDatesResult?.items || []);

    if (dates.length === 0) {
      this.passesAvailable = false;
    }

    // Convert this.availableDates to an object with sk: {availableDate}
    const availableDatesMap = {}
    for (const date of dates) {
      availableDatesMap[date.sk] = date;
    }

    this.availableDates = availableDatesMap;
    this.updatePassValidity(this.form.get('selectedDate').value);
  }

  private updatePassValidity(date?: string | null) {
    const productDate = (date && this.availableDates[date]) || Object.values(this.availableDates)[0];
    const context = productDate?.reservationContext;
    const start = BookingUtils.formatParkTime(context?.checkInAnchor ?? context?.temporalAnchors?.checkInTime);
    const end = BookingUtils.formatParkTime(context?.checkOutAnchor ?? context?.temporalAnchors?.checkOutTime);
    this.passValidity = start && end ? `Valid ${start} – ${end}` : null;
  }

  setFormPassesAvailable() {
    this.form.get('selectedDate').valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((date) => {
      if (!date) return;
      this.loadPassesAvailable(date);
    });
  }

  private async loadPassesAvailable(date: any) {
      // If product dates failed to load, don't try to load passes for any date
      if (this.datesLoadFailed) {
        this.loadingPasses = false;
        this.cdr.detectChanges();
        return;
      }

      clearTimeout(this.windowTimer);
      this.loadingPasses = true;
      this.passesAvailable = false;
      this.passStatus = 'available';
      // Reset inventory pool failure so this date can be retried
      this.inventoryPoolFailed = false;
      this.availableVisitorsAllowed = [];
      this.selectedDateStr = typeof date === 'string' ? date : (date?.['toISODate'] ? date['toISODate']() : String(date));
      this.waitingRoomActive = false;
      this.updatePassValidity(this.selectedDateStr);

      // Create a request ID for this inventory pool fetch to prevent race conditions
      this.pendingInventoryPoolRequestId++;
      const requestId = this.pendingInventoryPoolRequestId;

      // Check Mode 1 waiting room status for the selected date
      if (this.selectedCollectionId && this.selectedActivityType && this.selectedActivityId) {
        try {
          this.loadingService.addToFetchList(Constants.dataIds.ACTIVITY_DETAILS_RESULT);
          const res = await lastValueFrom(this.apiService.get(
            `activities/${this.selectedCollectionId}`,
            { activityType: this.selectedActivityType, activityId: this.selectedActivityId, startDate: this.selectedDateStr }
          ));
          this.loadingService.removeFromFetchList(Constants.dataIds.ACTIVITY_DETAILS_RESULT);
          this.waitingRoomActive = res?.['data']?.waitingRoomActive === true;
        } catch {
          // Fail open — booking API enforces server-side
          this.loadingService.removeFromFetchList(Constants.dataIds.ACTIVITY_DETAILS_RESULT);
        }
      }

      const selectedDate = this.availableDates[date];
      const resContext = selectedDate?.reservationContext;
      let inventoryPool = selectedDate?.inventoryPool;
      
      // When we select a date, get the inventory data for banners if not already set
      if (!inventoryPool) {
        const productId = this.getProductIdFromForm();
        inventoryPool = await this.inventoryPoolService.getInventoryPool(
          this.selectedCollectionId,
          this.selectedActivityType,
          this.selectedActivityId,
          productId,
          this.selectedDateStr
        );
      }
      
      if (requestId !== this.pendingInventoryPoolRequestId) {
        this.loadingPasses = false;
        this.cdr.detectChanges();
        return;
      }
      
      //const isReservable = resContext?.isReservable; will be used in future state to determine reservability from policies
      const minInv = resContext?.minDailyInventory;
      const maxInv = resContext?.maxDailyInventory;
      const reservationWindow = resContext?.temporalWindows?.reservationWindow;
      const reservationWindowOpen = this.parseDateTimeValue(reservationWindow?.open);
      const reservationWindowClose = this.parseDateTimeValue(reservationWindow?.close);
      const currentDateTime = this.serverTime.now();

      // Check if inventory pool lookup failed first, before any other status checks
      if (inventoryPool?.failed) {
        this.inventoryPoolFailed = true;
        this.passStatus = 'failed';
        this.passesAvailable = false;
        this.availableVisitorsAllowed = [{display: 'Unavailable', value: '0' }];
        this.loadingPasses = false;
        this.cdr.detectChanges();
        return;
      }

      // inventoryPool.isOpen indicates if passes are required. Display the banner
       if (inventoryPool && inventoryPool?.closureStatus === true) {
        this.passStatus = 'closed';
        this.passesAvailable = false;
        this.loadingPasses = false;
        this.cdr.detectChanges();
        return;
      }


      if ((inventoryPool && inventoryPool.isOpen === false) || inventoryPool?.available === null) {
        this.passStatus = 'not-required';
        this.passesAvailable = false;
        this.availableVisitorsAllowed = [{display: 'Unavailable', value: '0' }];
        this.loadingPasses = false;
        this.cdr.detectChanges();
        return;
      }

      // Check availability from inventory pool.
      // Only show sold-out if we have actual inventory data indicating 0 or less
      if (inventoryPool && inventoryPool.available !== null && inventoryPool.available !== undefined && inventoryPool.available <= 0) {
        this.passStatus = 'sold-out';
        this.passesAvailable = false;
        this.availableVisitorsAllowed = [{display: 'Unavailable', value: '0' }];
        this.loadingPasses = false;
        this.cdr.detectChanges();
        return;
      }

      // Server time, not the device clock, so a fast clock can't offer a booking the API refuses.
      if (reservationWindowOpen?.isValid && reservationWindowClose?.isValid && currentDateTime >= reservationWindowOpen && currentDateTime <= reservationWindowClose) {
        this.passesAvailable = true;
        this.reservationOpensAt = null;
      } else {
        this.passesAvailable = false;
        if (reservationWindowOpen?.isValid && currentDateTime < reservationWindowOpen) {
          this.passStatus = 'not-open-yet';
          this.reservationOpensAt = reservationWindowOpen.setZone(Constants.timeZoneIANA);
          this.scheduleWindowRecheck(reservationWindowOpen);
        }
      }

      // Provide the number of passes allowed using minimum count up to maximum.
      // Vehicle parking day-use passes are one pass per booking (one vehicle),
      // so cap the selectable count at 1 regardless of maxDailyInventory (#566).
      const isParking = this.selectedActivitySubType === 'vehicleParking';
      const effectiveMin = isParking ? 1 : minInv;
      const effectiveMax = isParking ? 1 : Math.min(maxInv, inventoryPool?.available || maxInv);
      const allowedVisitors = [];
      for (let i = effectiveMin; i <= effectiveMax; i++) {
        allowedVisitors.push({
          display: i.toString(),
          value: i.toString()
        });
      }
      this.availableVisitorsAllowed = allowedVisitors;
      
      // Auto-select 1 pass for vehicle parking
      if (isParking && this.availableVisitorsAllowed.length > 0) {
        this.form.get('selectedVisitors').setValue('1', { emitEvent: false });
      }
      
      this.loadingPasses = false;
      this.cdr.detectChanges();
  }

  private parseDateTimeValue(value: unknown): DateTime {
    if (typeof value === 'number') {
      return DateTime.fromMillis(value);
    }

    if (typeof value === 'string') {
      if (/^\d+$/.test(value)) {
        return DateTime.fromMillis(Number(value));
      }

      return DateTime.fromISO(value);
    }

    return DateTime.invalid('Invalid temporal window value');
  }

  public onCalendarDisplayChange() {
    this.cdr.detectChanges();
  }

  private getProductIdFromForm(): string {
    const selectedProductValue = this.form.get('selectedProduct').value;
    if (!selectedProductValue) return '';
    const productId = selectedProductValue.split('#')[1];
    return productId || '';
  }


  // Get the correct icon for the activity type using Constants.activityTypes
  getIcon(activityType, activitySubType) {
    return Constants.activityTypes[activityType]?.subTypes[activitySubType]?.iconClass || 'fa-solid fa-person-hiking';
  }

  // Waiting room admission returns the user to this page fresh (#259) — carry the
  // in-progress selections as query params so ngOnInit can restore them.
  private buildReturnUrlWithSelections(): string {
    const params = new URLSearchParams();
    const activity = this.form.get('selectedActivity').value;
    const product = this.form.get('selectedProduct').value;
    const date = this.selectedDateStr || this.form.get('selectedDate').value;
    const visitors = this.form.get('selectedVisitors').value;
    if (activity) params.set('activity', activity);
    if (product) params.set('product', product);
    if (date) params.set('date', date);
    if (visitors) params.set('visitors', visitors);

    const query = params.toString();
    // router.url excludes <base href>, and the waiting room assigns this value to
    // window.location.href verbatim — resolve it so it survives the /dayuse/ mount.
    const basePath = this.router.url.split('?')[0].replace(/^\//, '');
    return new URL(query ? `${basePath}?${query}` : basePath, document.baseURI).toString();
  }

  get holdRetryAt(): DateTime | null {
    return this.holdRetry?.key === this.holdSelectionKey() ? this.holdRetry.retryAt : null;
  }

  onHoldRetryElapsed(): void {
    this.holdRetry = null;
    this.cdr.detectChanges();
  }

  private holdSelectionKey(): string {
    return `${this.getProductIdFromForm()}#${this.selectedDateStr || this.form?.get('selectedDate')?.value}`;
  }

  async submit(): Promise<void> {
    // The loading overlay stops a second click, but not a second Enter key press.
    if (this.holdRetryAt || this.isSubmitting()) return;

    this.isSubmitting.set(true);
    try {
      await this.bookPass();
    } finally {
      this.isSubmitting.set(false);
    }
  }

  private async bookPass(): Promise<void> {
    // Gate the booking action when Mode 2 is active and user lacks admission
    if (this.waitingRoomService.mode2Active() &&
        !this.waitingRoomService.hasValidAdmission(this.mode2Key, '')) {
      window.location.href = this.waitingRoomService.buildMode2WaitingRoomUrl(this.buildReturnUrlWithSelections());
      return;
    }

    const date = this.selectedDateStr || this.form.get('selectedDate').value;

    // Check Mode 1 (facility-specific) waiting room — status cached when date was selected
    if (this.waitingRoomActive && this.selectedCollectionId && this.selectedActivityType && this.selectedActivityId && date) {
      const facilityKey = `${this.selectedCollectionId}#${this.selectedActivityType}#${this.selectedActivityId}`;
      if (!this.waitingRoomService.hasValidAdmission(facilityKey, date)) {
        this.goToWaitingRoom(date);
        return;
      }
    }
    const visitors = Number(this.form.get('selectedVisitors').value);
    const selectedProductValue = this.form.get('selectedProduct').value;
    const selectedProductName = this.availableProducts.find(product => product.value === selectedProductValue)?.display || '';
    
    // Extract productId from the selected product (format: "product::collectionId::activityType::activityId#productId")
    let productId = null;
    if (selectedProductValue) {
      const selectedProductId = selectedProductValue.split('#')[1];
      productId = selectedProductId || null;
    }

    if (!productId) {
      this.toastService.addMessage('Please select a pass type', 'Error', ToastTypes.ERROR);
      return;
    }

    const existingCartItem = this.cartService.items()[0];
    if (existingCartItem) {
      const proceed = await this.confirmReplaceCart(existingCartItem);
      if (!proceed) return;
      // Release the old hold before creating the new booking — otherwise the
      // API rejects a re-book of the same pass/date. (Ref #650.)
      await this.cartService.releaseCartItem(existingCartItem);
      // Drop the released item now; a failed new hold must leave the cart empty.
      this.cartService.removeFromCart(existingCartItem.id);
    }
    

    // Create booking immediately to reserve the inventory
    try {
      const bookingData = {
        startDate: date,
        endDate: date,
        productId: productId,
        quantity: visitors,
        collectionId: this.selectedCollectionId || '',
        activityId: this.selectedActivityId || '',
        activityType: this.selectedActivityType || '',
        facilityDisplayName: this.facility?.displayName || '',
        geozoneDisplayName: this.geozone?.displayName || '',
      };

      const booking = await this.bookingService.createBooking(
        bookingData,
        this.selectedCollectionId || '',
        this.selectedActivityType || '',
        this.selectedActivityId || '',
        date
      );

      const bookingId = booking?.bookingId || booking?.globalId || booking?.booking?.[0]?.data?.globalId || null;
      const sessionId = booking?.sessionId || booking?.booking?.[0]?.data?.sessionId || null;

      if (!bookingId || !sessionId) {
        throw new Error('Booking creation failed, no booking ID or session ID returned.');
      }

      // Add to cart with booking details for inventory reservation
      const selectedProductDate = this.availableDates[date];

      const cartItem: CartItem = {
        id: '',
        collectionId: this.selectedCollectionId || '',
        activityType: this.selectedActivityType || '',
        activitySubType: this.selectedActivitySubType || '',
        activityId: this.selectedActivityId || '',
        productId: productId,
        quantity: visitors,
        activityName: this.selectedActivityName || this.facility?.displayName || '',
        productName: selectedProductName,
        geozoneName: this.facility?.displayName || '',
        facilityName: this.facility?.displayName || '', //Feels like something is wrong here. Creating ticket investigate after.
        facilityId: this.facility?.facilityId,
        dateRange: [date, date],
        startDate: date,
        equipmentInformation: '',
        smsOptIn: false,
        endDate: date,
        namedOccupant: {
          firstName: '',
          lastName: ''
        },
        occupants: { totalAdult: visitors, totalSenior: 0, totalYouth: 0, totalChild: 0 },
        // TODO: these prevent a payment from being completed so long as they're hard-coded as 0
        feeInformation: { registrationFees: 0, transactionFees: 0, tax: 0, total: 0 },
        detailsStepCompleted: false,
        visitorDetailsStepCompleted: false,
        equipmentStepCompleted: false,
        paymentStepCompleted: false,
        areAllStepsCompleted: false,
        checkInAnchor: selectedProductDate?.reservationContext?.checkInAnchor ?? selectedProductDate?.reservationContext?.temporalAnchors?.checkInTime,
        checkOutAnchor: selectedProductDate?.reservationContext?.checkOutAnchor ?? selectedProductDate?.reservationContext?.temporalAnchors?.checkOutTime,
        bookingId: bookingId,
        sessionId: sessionId,
        sessionInitTime: booking?.sessionInitTime,
        sessionExpiry: booking?.sessionExpiry,
        holdLimits: booking?.holdLimits,
        vehicleInformation: [
          {
            licensePlate: '',
            licensePlateRegistrationRegion: '',
          }
        ],
      };

      this.cartService.addToCart(cartItem);
      this.toastService.addMessage('Item added to cart', 'Success', ToastTypes.SUCCESS);
      this.cdr.detectChanges();
      
      // Redirect to cart on success
      await this.router.navigate(['/cart']);
    } catch (error: any) {
      // The waiting room opened after this page last checked for it.
      if (error?.waitingRoom) {
        this.goToWaitingRoom(date);
        return;
      }
      console.error('Error creating booking:', error);
      const retryAt = parseHoldRetryAt(error);
      if (retryAt && retryAt > this.serverTime.now()) {
        this.holdRetry = { key: this.holdSelectionKey(), retryAt };
        this.cdr.detectChanges();
        return;
      }
      // API returns error text under `msg`; walk the usual shapes before
      // falling back to a generic message.
      const errorMessage =
        error?.error?.msg ||
        error?.error?.error ||
        error?.error?.Message ||
        error?.error?.message ||
        error?.message ||
        'Failed to create booking. Please try again.';
      this.toastService.addMessage(errorMessage, 'Error', ToastTypes.ERROR);
    }
  }

  // Sends the facility's own queue details; the waiting room page falls back to
  // the site-wide queue when the facility has none.
  private goToWaitingRoom(date: string): void {
    window.location.href = this.waitingRoomService.buildWaitingRoomUrl(
      this.selectedCollectionId || '',
      this.selectedActivityType || '',
      this.selectedActivityId || '',
      date,
      this.buildReturnUrlWithSelections(),
      this.facility?.displayName || ''
    );
  }

  // Prompt the user before replacing an existing cart item. Resolves true if they
  // confirm, false if they cancel or dismiss. Single-item cart semantics — see
  // CartService.addToCart.
  private confirmReplaceCart(existing: CartItem): Promise<boolean> {
    return new Promise(resolve => {
      const description = existing.productName
        ? `${existing.productName} (${existing.startDate})`
        : `your pending booking on ${existing.startDate}`;
      const modalRef = this.modalService.show(ConfirmationModalComponent, {
        initialState: {
          title: 'Replace pending booking?',
          body: `Your cart already has ${description}. Adding this booking will replace it.`,
          notes: holdReleaseNotes(existing),
          confirmText: 'Replace',
          cancelText: 'Cancel',
          confirmClass: 'btn btn-primary',
          cancelClass: 'btn btn-outline-secondary',
        },
      });
      let settled = false;
      const settle = (value: boolean) => {
        if (settled) return;
        settled = true;
        modalRef.hide();
        resolve(value);
      };
      modalRef.content?.confirmButton.subscribe(() => settle(true));
      modalRef.content?.cancelButton.subscribe(() => settle(false));
      modalRef.onHide?.subscribe(() => settle(false));
    });
  }

  // Method to check if the user's email is verified
  async checkUserEmailVerification() {
    this.emailVerificationLoaded = false;
    this.emailVerified = await this.authService.checkEmailVerification();
    this.emailVerificationLoaded = true;
    this.cdr.detectChanges();
  }

  onEmailVerified() {
    this.emailVerified = true;
    this.cdr.detectChanges();
    const product = this.form.get('selectedProduct').value;
    if (product) this.loadProductDates(product);
  }

  ngAfterViewInit(): void {
    // A scroll listener, not an IntersectionObserver: at the page bottom the last
    // section's top never reaches the 15% line, so no threshold fires there.
    // Outside the zone, or every scroll frame runs app-wide change detection.
    this.sectionEls = Array.from(document.querySelectorAll('.scroll-anchor')) as HTMLElement[];
    if (!this.sectionEls.length) return;
    this.zone.runOutsideAngular(() =>
      this.scrollEvents.forEach(e => window.addEventListener(e, this.onScroll, { passive: true }))
    );
    this.updateActiveSection();
  }

  private onScroll = (): void => this.updateActiveSection();

  private updateActiveSection(): void {
    const vh = window.innerHeight;
    // The last section whose top has passed the 15% line, or the last section
    // once the page has bottomed out and nothing more can reach that line. The
    // 4px slack absorbs fractional scroll offsets at non-100% browser zoom. A page
    // too short to scroll is "at the bottom" at rest, so it doesn't count.
    const scrollHeight = document.documentElement.scrollHeight;
    const atBottom = scrollHeight > vh && window.scrollY + vh >= scrollHeight - 4;
    const passed = this.sectionEls.filter(s => s.getBoundingClientRect().top <= vh * 0.15 + 1);
    const active = (atBottom ? this.sectionEls.at(-1) : passed.at(-1) ?? this.sectionEls[0])!.id;
    if (active !== this.activeSection) {
      this.activeSection = active;
      this.cdr.detectChanges();
    }
  }

  scrollToSection(event: Event, id: string): void {
    event.preventDefault();
    this.activeSection = id;
    const el = document.getElementById(id);
    if (!el) return;
    // scrollIntoView and smooth scrolling both stall in this layout, so jump
    // the window directly.
    const top = el.getBoundingClientRect().top + window.scrollY - 24;
    window.scrollTo({ top, behavior: 'instant' as ScrollBehavior });
  }

  // Short steps rather than one long timeout: timers pause while a device sleeps.
  private scheduleWindowRecheck(opensAt: DateTime): void {
    clearTimeout(this.windowTimer);
    const msUntilOpen = opensAt.toMillis() - this.serverTime.now().toMillis();
    if (msUntilOpen <= 0) {
      this.loadPassesAvailable(this.form.get('selectedDate').value).then(() => this.cdr.detectChanges());
      return;
    }
    this.windowTimer = setTimeout(() => this.scheduleWindowRecheck(opensAt), Math.min(msUntilOpen + 250, 60_000));
  }

  ngOnDestroy(): void {
    this.scrollEvents.forEach(e => window.removeEventListener(e, this.onScroll));
    clearTimeout(this.windowTimer);
    this.cdr.detectChanges()
  }
}
