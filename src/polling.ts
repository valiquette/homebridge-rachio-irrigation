
import { Service, Characteristic, Logging, PlatformConfig } from 'homebridge';
import RachioPlatform from './rachioplatform.js';
import RachioAPI from './rachioapi.js';

export default class poll {
	public readonly Service: typeof Service;
	public readonly Characteristic: typeof Characteristic;
	poll: number[][];
	warned: boolean;
	lastInterval: number[];
	timeStamp: number[];
	startTime: number[];
	liveUpdate: boolean[];
	liveTimeout: number;
	liveRefresh: number;

	constructor(
		private readonly platform: RachioPlatform,
		private readonly log: Logging = platform.log,
		private readonly config: PlatformConfig = platform.config,
		private rachioapi = new RachioAPI(platform),
	) {
		this.Service = platform.Service;
		this.Characteristic = platform.Characteristic;
		this.poll = [];
		this.warned = false;
		this.lastInterval = [];
		this.timeStamp = [];
		this.startTime = [];
		this.liveUpdate = [];
		this.liveTimeout = this.config.liveRefreshTimeout ? this.config.liveRefreshTimeout : 2; //min
		this.liveRefresh = this.config.liveRefreshRate ? this.config.liveRefreshRate : 20; //sec
	}

	async detectDuplicate(index: number) {
		//check for duplicate call
		const delta: number[] = [];
		const waitTime: number = 500;
		if (this.timeStamp[index] == undefined) {
			this.timeStamp[index] = new Date().getTime() - (waitTime);
		}
		delta[index] = new Date().getTime() - this.timeStamp[index];
		if (delta[index] < waitTime) {
			//calls within the wait time will be skipped as duplicate
			this.log.debug(`Skipped new live update due to duplicate call, timestamp delta ${delta[index]} ms, waiting for ${waitTime} ms`);
			return true;
		} else {
			this.timeStamp[index] = new Date().getTime();
			return false;
		}
	}

	async startLiveUpdate(valveService: Service) {
		const interval: number[] = [];
		const index: number = this.platform.valveServices.findIndex(valve => valve.subtype === valveService.subtype);
		if (index < 0) {
			this.log.debug('invalid index');
			return;
		}
		if (await this.detectDuplicate(index)) {
			return;
		};

		if (!this.liveUpdate[index]) {
			this.startTime[index] = new Date().getTime(); //live refresh start time
			clearInterval(interval[index]);
			this.liveUpdate[index] = true;
			this.getUpdate(valveService, interval); //first call
			this.log.debug(`Starting live update ${valveService.displayName} at ${(new Date().getTime() - this.startTime[index]) / 1000} sec`);
		}

		clearInterval(this.lastInterval[index]);
		interval[index] = Number(setInterval(async () => {
			if (new Date().getTime() - this.startTime[index] > this.liveTimeout * 60 * 1000) {
				clearInterval(interval[index]);
				this.liveUpdate[index] = false;
				this.getUpdate(valveService, interval); //last call
				this.log.debug(`Live update stopped ${interval[index]} last polled ${valveService.displayName} at ${(new Date().getTime() - this.startTime[index]) / 1000} sec`);
				return;
			}
			this.getUpdate(valveService, interval); //remaining calls.
			this.log.debug(`Live update ${interval[index]} polled ${valveService.displayName} at ${(new Date().getTime() - this.startTime[index]) / 1000} sec`);
		}, this.liveRefresh * 1000));
		this.log.debug(`Live update restarted ${this.lastInterval[index]} now ${interval[index]} for ${valveService.displayName} at ${(new Date().getTime() - this.startTime[index]) / 1000} sec`);
		this.lastInterval[index] = interval[index];
	}

	async getUpdate(valveService: Service, interval: number[]) {
		const pause = (delay: number) => new Promise(resolve => setTimeout(resolve, delay));
		const index = this.platform.valveServices.findIndex(valve => valve.subtype === valveService.subtype);
		try {
			this.log.debug(`updating valve Id ${index}`);
			// eslint-disable-next-line @typescript-eslint/no-explicit-any -- maybe undefined
			const response: any = await this.rachioapi.getValve(this.platform.token, valveService.subtype).catch((err) => {
				this.log.error(`Failed to get valve ${err}`);
			});

			const remaining = response.headers.get('x-ratelimit-remaining');
			const limit = response.headers.get('x-ratelimit-limit');
			const reset = response.headers.get('x-ratelimit-reset').replace(/\[...]/, ''); //remove [UTC] for valid date regex= /\[...]/
			const resetTime = new Date(reset).toLocaleTimeString();
			if (remaining / limit < 0.20) {
				this.log.warn(`Used ${limit - remaining} API calls out of ${limit} ${Math.round(remaining / limit * 100)}% left until reset at ${resetTime}, try adjusting polling settings`);
			}

			if (response.status == 429) {
				this.log.warn('exceeded API rate limiting for the day, backing off');
				clearInterval(interval[index]);
				await pause(new Date(reset).getTime() - Date.now() + 60000);
				return;
			}

			if (response.status == 200) {
				const update = response?.data;
				let timeRemaining = 0;
				let duration = update.valve.state.desiredState.defaultRuntimeSeconds;

				if (update.valve.state.reportedState.lastWateringAction) {
					const start = update.valve.state.reportedState.lastWateringAction.start;
					duration = update.valve.state.reportedState.lastWateringAction.durationSeconds;
					const endTime = new Date(start).getTime() + duration * 1000;
					timeRemaining = Math.max(Math.round((endTime - Date.now()) / 1000), 0);

					valveService.getCharacteristic(this.Characteristic.Active).updateValue(this.Characteristic.Active.ACTIVE);
					valveService.getCharacteristic(this.Characteristic.InUse).updateValue(this.Characteristic.InUse.IN_USE);
					valveService.getCharacteristic(this.Characteristic.SetDuration).updateValue(duration);
					valveService.getCharacteristic(this.Characteristic.RemainingDuration).updateValue(timeRemaining);
					this.platform.endTime[index] = endTime;
				} else {
					valveService.getCharacteristic(this.Characteristic.Active).updateValue(this.Characteristic.Active.INACTIVE);
					valveService.getCharacteristic(this.Characteristic.InUse).updateValue(this.Characteristic.InUse.NOT_IN_USE);
					//valveService.getCharacteristic(this.Characteristic.SetDuration).updateValue(duration)
					//valveService.getCharacteristic(this.Characteristic.RemainingDuration).updateValue(0)
					this.platform.endTime[index] = 0;
				}
				return;
			}
		} catch (err) {
			this.log.error(`Error trying to update valve status${err}`);
		}
	}
}
