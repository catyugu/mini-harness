# Headless

English | [中文](README.zh.md)

The default Headless Profile starts a new conversation and runs one prompt in the foreground. It adds the Headless entry to the base services and disables generated titles and terminal tools requiring browser approval.

```sh
mini-harness headless --model local-provider/my-model --prompt 'Summarize this project.'
mini-harness headless --cwd ./project < prompt.txt
mini-harness headless --help
```

Configure the [provider](../../model/provider-pi/README.md) in the shared Home first. `--model` selects a configured provider and model. After successful selection the Profile remembers it. Without `--prompt`, the command reads UTF-8 from a pipe until EOF. The final answer goes to stdout after settlement. Errors go to stderr with exit status 1. Sessions retain the history.

The module declares CLI options without activating the plugin. It awaits the Run in `harness/open` after recovery, then asks `harnessLaunch` to shut down so the Host can close the Profile after boot.
