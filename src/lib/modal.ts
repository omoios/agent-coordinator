// Modal serves each `fastapi_endpoint` at its own subdomain following the
// pattern `{workspace}--{app}-{function-slug}.modal.run`. We store the
// `{workspace}--{app}` prefix in env.MODAL_API_URL and derive each endpoint.

export function modalEndpointUrl(modalApiUrl: string, fnName: string): string {
  // Modal converts underscores in function names to dashes in the URL slug.
  const slug = fnName.replace(/_/g, "-");
  return `${modalApiUrl}-${slug}.modal.run`;
}
