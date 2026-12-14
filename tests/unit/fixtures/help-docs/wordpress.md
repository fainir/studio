---
id: importing.wordpress
title: Import a WordPress site
summary: Bring the pages, posts and pictures of a WordPress site into Studio.
aliases:
  - WXR export
  - move from WordPress
---

Studio reads a WordPress **export file** (WXR), so nothing on your old site changes.

## Start a new project from WordPress {#new-project}

<!-- destination: welcome.wordpress -->

1. Open **Welcome**.
2. Choose *Import from WordPress*, then pick your `.xml` file.
   - Pages become pages.
   - Posts become posts — dates, authors & tags included!

See [moving an existing site](help:importing.wordpress#existing-project) or the [WordPress guide](https://wordpress.org/documentation/article/tools-export-screen/).

## Import into this project {#existing-project}

<!-- destination: import.wordpress -->
<!-- destination: history.versions -->

Import adds to what is there; your project keeps a version first.

### Before you start

The export file starts like this, and Studio checks it is one:

```yaml
---
id: not.an-article
title: A fenced example that looks like metadata
---
## Not a section {#not-a-section}
<!-- destination: import.wordpress -->
```

> Tip: run the import again at any time, nothing is duplicated.
