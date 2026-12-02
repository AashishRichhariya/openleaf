/*
 * How openleaf wires Umami in. A plain module (not 'use client'): the server renders the script tag
 * with this name (UmamiAnalytics), and the browser defines the function under it (AddressCleanup).
 */

/** The global function Umami's script calls before each request, named by its data-before-send attribute */
export const BEFORE_SEND = 'openleafBeforeSend';
