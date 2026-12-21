import type { ApplicationConfig } from "../../types/gateway.types.js";

export class ApplicationRegistry {
  private readonly applications = new Map<string, ApplicationConfig>();

  constructor(initial: ApplicationConfig[]) {
    this.replace(initial);
  }

  replace(applications: ApplicationConfig[]) {
    this.applications.clear();
    for (const application of applications) this.applications.set(application.id, application);
  }

  set(application: ApplicationConfig) {
    this.applications.set(application.id, application);
  }

  delete(id: string) {
    this.applications.delete(id);
  }

  get(id: string) {
    return this.applications.get(id);
  }

  list() {
    return [...this.applications.values()];
  }
}
