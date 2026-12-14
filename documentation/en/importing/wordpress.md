---
id: importing.wordpress
title: Import a WordPress site
summary: Copy the pages, posts and pictures of a WordPress site into a new or existing Studio project, once or kept in step.
aliases:
  - WXR export
  - WordPress export file
  - move from WordPress
  - migrate WordPress
---

Studio reads a file taken from your WordPress site and copies its content into a project. Nothing on the WordPress site changes. [Start a new project from the file](help:importing.wordpress#new-project), [add it to a project you already have](help:importing.wordpress#existing-project), or [connect a collection to the site](help:importing.wordpress#connected-source) if it should keep following the original.

## Start a new project from WordPress {#new-project}

<!-- destination: welcome.wordpress -->

Use this when you have no project for the site yet.

1. On **Welcome**, choose **WordPress site…** under **Import**, or **New Project from WordPress Site…** in the File menu, and pick the file. You can also drop the file onto Welcome.
2. Studio opens **New project from WordPress**. Choose a design for the new site, then name the project and create it.
3. The new project opens on an import review. Check what will come across, then confirm.

Under **The old site's settings**, the review offers the tagline and language the file gives, beside what the project has now. In a new project, those that can be used and would change something start ticked, so they take the place of the design's sample description and language. Untick one to keep the project's own. An export file never changes the name you gave the project. A database or backup offers its site name too, ticked when it differs.

Nothing is added until you confirm the review.

## Import into this project {#existing-project}

<!-- destination: import.wordpress -->

Use this to add a WordPress site to a project that is already open, such as posts for an existing blog. It is a one-time copy: later changes on the WordPress site do not follow.

1. Choose **Import…** from the command menu to bring in the whole site, pages included. The **Import…** button in the Posts panel imports into that blog only, and leaves a WordPress export's pages out.
2. Choose **Choose a file…**, or drop the file onto the dialog.
3. Review what Studio found: the pages and posts, where they will go, and any pictures that could not be found. Change the choices if you need to. An export file's tagline and language are offered too, but start unticked, so the project keeps its own unless you tick them. A database's or backup's settings start ticked.
4. Choose the confirm button, which names what it will import. **Cancel** leaves the project as it was.

Importing again later is a new one-time copy, not a sync.

## Which file to choose {#file-types}

Studio reads these from a WordPress site:

- A WordPress **export file** (also called a WXR file, short for WordPress eXtended RSS). It is an XML file. In WordPress, go to **Tools → Export**.
- A database dump, ending in `.sql` or `.sql.gz`, from the site's host or a backup plugin.
- A **backup** made by Duplicator (`.zip` or `.daf`) or All-in-One WP Migration (`.wpress`).

Choosing the file and reviewing it are separate steps. Picking a file shows the review and changes nothing until you confirm it.

## Bring the pictures too {#pictures}

An export file lists pictures but does not hold them. To bring them across:

- Put the site's `uploads` folder beside the export file, or
- Put the export and its `uploads` folder in one ZIP file, or
- Choose a Duplicator or All-in-One WP Migration backup, which holds the pictures itself.

Pictures that cannot be found are listed in the review and are not included. If the review offers to download them from the old site, they may still be there, so choose that before confirming. Studio does not recreate the site's plugins, and it does not invent images that are missing.

## Keep a collection in step with the site {#connected-source}

A one-time import is right when you are moving to Studio and leaving WordPress behind. If the WordPress site stays where you write, connect it to an empty collection of articles, such as a blog's posts or pages, that is not connected to another source. Its posts or pages are read from the site's address with their pictures, and changes made on WordPress come across each time the collection syncs.

A connected collection follows its source. An import copies once and then stands alone.
