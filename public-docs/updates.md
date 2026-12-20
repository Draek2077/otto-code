---
title: Updates
description: How Otto releases work, the difference between stable and beta channels, and how to opt in to earlier updates.
nav: Updates
order: 5
category: Getting started
---

<!-- OTTO(website): retain Otto public site and manual content. -->

# Updates

Otto ships updates through two channels: **Stable** and **Beta**.

Most releases go out on the stable channel. Betas are release candidates that let you test what's coming next before it rolls out to everyone.

## Version numbers

Otto follows [Semantic Versioning](https://semver.org) with prerelease tags.

A stable release looks like this:

```
v0.1.90
```

A beta for the same release looks like this:

```
v0.1.90-beta.1
```

If a release needs more testing, the next candidate keeps the same base version:

```
v0.1.92-beta.1
v0.1.92-beta.2
v0.1.92-beta.3
```

When the release is ready, the final stable tag is `v0.1.92`, not `v0.1.93`. The betas are checkpoints on the way to the same stable version.

## Stable channel

Otto starts on **Stable**. Desktop releases normally roll out over **36 hours**. A particular release can have a shorter or longer rollout. Choose **Check** in **Settings → About → App updates** to bypass that delay. If a newer version is available, Otto offers to download or install it.

In **Automatic updates**, choose **Auto** for background checks and downloads, **Notify** to decide when to download, or **Off** to check manually. Save your work before restarting.

## Beta channel

The beta channel gets every prerelease as soon as it's published, with no rollout delay. When a beta is promoted to stable, beta users receive that stable update immediately too.

Betas are the best way to get fixes and features early. If you hit a bug, report it. Beta feedback is what makes stable releases reliable.

### How to join the beta channel

In the desktop app:

1. Open **Settings**
2. Go to **About**
3. Under **Release channel**, select **Beta** and confirm with **Use Beta**

The app will check for beta updates from then on.

## App stores

Desktop releases and the CLI are usually available first. App Store and Play Store releases can lag behind because they go through review.

The desktop channel setting applies only to that computer. If you installed an Android APK directly, check the [Otto releases page](https://github.com/Draek2077/otto-code/releases) for a newer build.

## What to do if something breaks

Beta builds are expected to have rough edges. If a beta causes problems, you can switch back to the stable channel in **Settings → About → Release channel**. The next newer Stable release will install normally. Switching channels keeps the currently installed version until a newer build is available.

If you need a fix that hasn't shipped to stable yet, stay on beta and report the issue. Most problems found in beta are fixed before the stable release.
