// Modal serves each `fastapi_endpoint` at its own subdomain following the
// pattern `{workspace}--{app}-{function-slug}.modal.run`. We store the
// `{workspace}--{app}` prefix in env.MODAL_API_URL and derive each endpoint.

export function modalEndpointUrl(modalApiUrl: string, fnName: string): string {
  // Modal converts underscores in function names to dashes in the URL slug.
  const slug = fnName.replace(/_/g, "-");
  // Local-dev override: a localhost base routes by path (`{base}/{slug}`) so a
  // local mock-Modal server can stand in for Modal. Real Modal bases never use
  // localhost, so production routing is unaffected.
  if (modalApiUrl.includes("localhost") || modalApiUrl.includes("127.0.0.1")) {
    return `${modalApiUrl.replace(/\/$/, "")}/${slug}`;
  }
  return `${modalApiUrl}-${slug}.modal.run`;
}
