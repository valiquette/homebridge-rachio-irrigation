/* eslint-disable @typescript-eslint/no-explicit-any */

//Helpers to keep the API key and the webhook user and password out of the log

//remove user:password@ from a webhook address
export function hideCredentials(address: string) {
	return address.replace(/\/\/.*@/s, '//');
}

//request errors also carry the request headers and body, only pick what is safe to log
export function errorToLog(err: any) {
	return JSON.stringify({
		name: err?.name,
		message: err?.message,
		code: err?.code,
		status: err?.response?.status,
		method: err?.config?.method,
		baseURL: err?.config?.baseURL,
		url: err?.config?.url,
	}, null, 2);
}

//webhook responses include the address, which can contain user:password@
export function webhooksToLog(data: any) {
	return JSON.stringify(data, (key, value) => key === 'url' && typeof value === 'string' ? hideCredentials(value) : value, 2);
}
