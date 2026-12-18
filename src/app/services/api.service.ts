import { HttpClient, HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { inject, Injectable, OnDestroy } from '@angular/core';
import { Subscription, merge, of, fromEvent, map, throwError, catchError, from, switchMap } from 'rxjs';
import { ConfigService } from './config.service';
import { AuthService } from './auth.service';
import { ServerTimeService } from '@digitalspace/reserve-rec-shared/waiting-room';


@Injectable({
  providedIn: 'root',
})
export class ApiService implements OnDestroy {
  public token: string;
  public isMS: boolean; // IE, Edge, etc
  networkStatus = false;
  networkStatus$: Subscription = Subscription.EMPTY;
  private headers;
  private http: HttpClient;

  apiPath: string;
  env: 'local' | 'dev' | 'test' | 'prod';

  constructor(private serverTime: ServerTimeService,
    private configService: ConfigService,
    private authService: AuthService
  ) {
    this.http = inject(HttpClient);
  }

  // Provide a getter for others to check current state.
  get isNetworkOffline() {
    return !this.networkStatus;
  }

  errorHandler(error: HttpErrorResponse) {
    return throwError(() => error);
  }

  ngOnDestroy(): void {
    this.networkStatus$.unsubscribe();
  }

  init() {
    // If config is setting api, override.
    if (this.configService.config['API_LOCATION']) {
      if (this.configService.config['API_PATH'] && this.configService.config['API_LOCATION'] !== 'http://localhost:3000') {
        this.apiPath = this.configService.config['API_LOCATION'] + this.configService.config['API_PATH'];
      } else {
        this.apiPath = this.configService.config['API_LOCATION'];
      }
    } else {
      // Resolve against <base href> so the app works both at the domain root
      // (-> origin/api) and path-mounted behind the front door (-> origin/dayuse/api).
      this.apiPath = new URL('api', document.baseURI).toString();
    }

    this.headers = new HttpHeaders({
      'Content-Type': 'application/json',
    });

    if (!this.headers) {
      console.log('No API key provided.');
    }

    this.env = this.configService.config['ENVIRONMENT'];
    this.checkNetworkStatus();
  }

  private async updateHeaders() {
    this.token = await this.authService.getFreshToken();
    if (this.token) {
      this.headers = this.headers.set('Authorization', `Bearer ${this.token}`);
      console.log('Using JWT token auth');
    } else {
      // Drop a previously-set Authorization so headers track the current auth state
      // (e.g. after logout). Without this, the Bearer from the last logged-in request
      // would persist on this.headers and be sent on subsequent unauthenticated calls.
      this.headers = this.headers.delete('Authorization');
    }
  }

  checkNetworkStatus() {
    this.networkStatus = navigator.onLine;
    this.networkStatus$ = merge(of(null),
      fromEvent(window, 'online'),
      fromEvent(window, 'offline')
    )
      .pipe(map(() => navigator.onLine))
      .subscribe((status) => {
        console.log(status === false ? 'Network Offline' : 'Network Online');
        this.networkStatus = status;
      });
  }

  public getEnvironment(): string {
    return this.env;
  }

  private readBody(response: any) {
    this.serverTime.record(response?.body);
    return response?.body;
  }

  get(pk, queryParamsObject = null as any) {
    if (this.networkStatus) {
      const queryString = this.generateQueryString(queryParamsObject);
      // If logged in, add the JWT token to the headers.
      return from(this.updateHeaders()).pipe(
        switchMap(() => this.http.get(`${this.apiPath}/${pk}?${queryString}`, { headers: this.headers, observe: 'response' })),
          map(response => this.readBody(response)),
          catchError(this.errorHandler)
        );
    } else {
      throw 'Network Offline';
    }
  }

  put(pk, obj, queryParamsObject = null as any) {
    if (this.networkStatus) {
      const queryString = this.generateQueryString(queryParamsObject);
      // If logged in, append the JWT token to the headers.
      return from(this.updateHeaders()).pipe(
        switchMap(() => this.http.put<any>(`${this.apiPath}/${pk}?${queryString}`, obj, { headers: this.headers, observe: 'response' })),
          map(response => this.readBody(response)),
          catchError(this.errorHandler));
    } else {
      throw 'Network Offline';
    }
  }

  post(pk, obj, queryParamsObject = null as any) {
    if (this.networkStatus) {
      const queryString = this.generateQueryString(queryParamsObject);
      // If logged in, append the JWT token to the headers.
      return from(this.updateHeaders()).pipe(
        switchMap(() => this.http.post<any>(`${this.apiPath}/${pk}?${queryString}`, obj, { headers: this.headers, observe: 'response' })),
          map(response => this.readBody(response)),
          catchError(this.errorHandler)
        );
    } else {
      throw 'Network Offline';
    }
  }

  delete(pk, queryParamsObject = null as any) {
    if (this.networkStatus) {
      const queryString = this.generateQueryString(queryParamsObject);
      return from(this.updateHeaders()).pipe(
        switchMap(() => this.http.delete<any>(`${this.apiPath}/${pk}?${queryString}`, { headers: this.headers })),
        catchError(this.errorHandler));
    } else {
      throw 'Network Offline';
    }
  }

  private generateQueryString(queryParamsObject) {
    let queryString = '';
    if (queryParamsObject) {
      for (const key of Object.keys(queryParamsObject)) {
        queryString += `&${key}=${queryParamsObject[key]}`;
      }
      queryString = queryString.substring(1);
    }
    return queryString;
  }

  private buildUrl(apiPath, pathArray, queryParamsObject) {
    let url = apiPath;
    pathArray.forEach((path) => {
      url += `/${path}`;
    });
    url += `?${this.generateQueryString(queryParamsObject)}`;

    return url;
  }
}
