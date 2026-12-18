# Starting a Profile

English | [中文](README.zh.md)

The Host owns the process. The Profile selects a composition. Web and Headless are two ways to use that composition, not separate plugin systems.

| Package                        | Responsibility                                                                         |
| ------------------------------ | -------------------------------------------------------------------------------------- |
| [host](host/README.md)         | Registers each instance and coordinates maintenance, status and shutdown.              |
| [profile](profile/README.md)   | Prepares the npm project, resolves declarations and starts or closes the Cordis graph. |
| [web-app](web-app/README.md)   | Starts the listener, serves browser resources and publishes active companions.         |
| [headless](headless/README.md) | Runs a single prompt in the foreground without a browser.                              |

- [environment](environment/README.md): Home and working directory identity.
- [frontend-contribution](frontend-contribution/README.md): Attach a browser companion for one Fiber lifetime.
- [module-resolution](module-resolution/README.md): Resolve ESM from a declaring module.
