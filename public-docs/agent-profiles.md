---
title: Agent profiles
description: Otto calls saved agent profiles Personalities.
nav: Agent profiles
order: 32
category: Orchestration
---

<!-- OTTO(website): retain Otto public site and manual content. -->

# Agent profiles

Otto calls saved agent profiles **Personalities**. Open **Settings → your host → Teams**
to configure a named identity with its provider, model, mode, effort, instructions, and delegation
guidance. See [Personalities](/docs/personalities) for the current controls and launch behavior.

Open the model picker in a draft to apply a Personality. You can adjust its model and other settings before sending. A saved system prompt applies when the chat starts. Editing the profile later leaves existing chats alone.

Use the notes to describe the role. For example, assign one profile to review browser behavior and another to check data migrations. An orchestrator can read the available roles with `list_profiles` and pass `profileId` and the provider and model to `create_agent`.

A [custom provider profile](/docs/custom-providers#multiple-profiles) is different: it configures a
provider endpoint, command, credentials, or model catalog in the host's `agents.providers` map.
A Personality chooses a configured provider and adds its identity and launch settings.
