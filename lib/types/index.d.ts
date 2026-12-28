import type { Context } from '@deepseek-ai/cordis'

/** Host half: forwards a browser "AI retitle" request to `sessionTitle.refresh`. */
export declare const name: 'dsh-session-pin'

/** Host services this plugin reads. */
export declare const inject: readonly ['sessions', 'sessionTitle', 'webServer']

/** Mounts `POST /dsh-session-pin/retitle`. */
export declare function apply(ctx: Context): void
