# Headless

Headless runs one prompt in a new conversation in the selected working directory. The shipped headless Profile adds this Cordis plugin to the base execution services. It disables AI-generated titles and terminal tools that require a browser for approvals.

```sh
mini-harness headless --model local-provider/my-model --prompt 'Summarize this project.'
mini-harness headless --cwd ./project < prompt.txt
mini-harness headless --help
```

`--model` selects a provider and model from the existing model store. After a successful selection, the headless Profile remembers the model for later invocations without `--model`. Provider definitions and credentials use the shared application home. Set them up before running headless. See [Pi provider](../../model/provider-pi/README.md) for provider and credential storage.

When `--prompt` is omitted, the plugin reads UTF-8 from piped stdin until EOF. The final assistant answer goes to stdout after the Run settles. Errors go to stderr and set exit status 1. The conversation and its history are saved by the usual session services. Run the Profile in the foreground.

The module declares its CLI options without activating a plugin. The plugin awaits its one-shot run in `harness/open`, after Profile startup and recovery. It requests process shutdown through `harnessLaunch` so Host can close the Profile after boot completes.
