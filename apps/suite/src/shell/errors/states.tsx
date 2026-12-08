// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { ErrorState } from "@jeswr/suite-ui";
import { useState } from "react";
import { RequestAccess, type RequestAccessProps } from "../share/request-access";

/**
 * 403 for a `[ref]` route (02-suite-shell §6): with `request` and the `accessRequests` capability,
 * "Request access" opens the request form, which sends a real request to the owner's inbox.
 * Without it the form explains how to ask the owner and offers Copy my Account ID.
 */
export function ForbiddenState({
  onRequestAccess,
  onSwitchAccount,
  request,
}: {
  onRequestAccess?: () => void;
  onSwitchAccount: () => void;
  request?: RequestAccessProps | undefined;
}) {
  const [asking, setAsking] = useState(false);
  const canRequest = Boolean(request?.caps.accessRequests && request.adapter.requestAccess);
  const requestAction = request
    ? canRequest
      ? () => setAsking(true)
      : undefined
    : onRequestAccess;
  return (
    <ErrorState
      error="forbidden"
      accessRequests={Boolean(requestAction)}
      actions={{
        ...(requestAction ? { requestAccess: requestAction } : {}),
        switchAccount: onSwitchAccount,
      }}
    >
      {request && (asking || !canRequest) && <RequestAccess {...request} />}
    </ErrorState>
  );
}
export function UnreachableState({
  onRetry,
  onShowSaved,
}: {
  onRetry: () => void;
  onShowSaved?: () => void;
}) {
  return (
    <ErrorState
      error="unreachable"
      actions={{ retry: onRetry, ...(onShowSaved ? { showSavedCopies: onShowSaved } : {}) }}
    />
  );
}
