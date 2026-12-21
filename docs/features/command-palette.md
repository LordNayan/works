---
id: command-palette
title: Search and Command Palette
sidebar_label: Command Palette
description: One search box for the whole dashboard. Find records in your workspace, jump to any screen, or run a command, from the keyboard.
---

# Search and Command Palette

The palette is one search box for the whole dashboard. It finds Missions, Tasks, Agents, Works and other records of your workspace, opens any dashboard screen, and runs commands such as **New Task** or **Toggle dark mode**.

## Opening it

| How                                   | Where it works                                                                          |
| ------------------------------------- | --------------------------------------------------------------------------------------- |
| `Ctrl` + `K`, or `⌘K` on a Mac        | Every dashboard page, even while you type in a field                                    |
| `/`                                   | Every dashboard page, when you are not typing in a field                                |
| **Search…** at the top of the sidebar | The field shows the shortcut beside it; with the sidebar collapsed, it is a search icon |
| The search icon in the top bar        | Only while the sidebar is hidden or shown as an overlay, on narrow screens              |

On the Knowledge Base workbench, `Ctrl` + `K` opens the workbench's own search instead.

## Before you type

The empty palette shows, in this order:

1. When the fleet hub is on, the sessions that are waiting for you.
2. **Recent**: up to five records you opened from the palette. They are kept in this browser, for you and the workspace you are in, for up to 90 days.
3. **Suggested**: **New Mission**, **New Task**, **Open Help** and **Toggle dark mode**.

## Searching

- One character filters your recent records and the commands.
- From two characters, the palette also searches the screens and the **Missions**, **Tasks**, **Agents**, **Works**, **Ideas**, **Skills**, **Teams** and **Knowledge** of your workspace. Results come only from the workspace you are in.
- Each group shows its first five rows, then **Show all**. A group that holds an exact match moves to the top.
- When nothing matches, the palette offers **Ask Ever SI about** your words, **Create a Task from** them, or **Open Help**.

**Enter** opens the selected record or screen, or runs the selected command. A record you open this way joins **Recent**.

## Commands

| Command                                                                                                                              | What it does                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| **New Mission**, **New Task**, **New Idea**, **New Work**, **New Agent**, **New Team**, **New Skill**, **New Goal**, **New Meeting** | Opens the matching creation screen                                       |
| **Search works**                                                                                                                     | Opens the Works list with its search field ready                         |
| **Open Help**, **Keyboard shortcuts**                                                                                                | Opens the Help drawer, on its Manual or Shortcuts tab                    |
| **App Launcher**                                                                                                                     | Opens the [App Launcher](./app-launcher.md); shown only when it is on    |
| **Toggle dark mode**                                                                                                                 | Switches between light and dark                                          |
| **Collapse sidebar** or **Expand sidebar**                                                                                           | Whichever applies                                                        |
| **Open Ever SI** or **Close Ever SI**                                                                                                | Whichever applies                                                        |
| **Copy link to this page**                                                                                                           | Copies the address of the page you are on                                |
| **Switch workspace → name**                                                                                                          | One per other workspace you belong to                                    |
| **Switch Work → name**                                                                                                               | Inside a Work only: opens the same tab of another Work your search found |
| **Sign out**                                                                                                                         | Signs you out                                                            |

Commands also answer to other words: "dark mode" finds **Toggle dark mode**, and "log out" finds **Sign out**.

## Keys

| Key                         | Action                                        |
| --------------------------- | --------------------------------------------- |
| `↑` `↓`                     | Move through the rows                         |
| `Enter`                     | Open or run the selected row                  |
| `Ctrl`/`⌘` + `Enter`        | Open the selected record in a new tab         |
| `Tab`                       | Show only the selected row's group            |
| `Shift` + `Tab`             | Show every group again                        |
| `Ctrl`/`⌘` + `1` to `9`     | Open the first to ninth visible row           |
| `Backspace` in an empty box | Remove the group filter, or close the palette |
| `Esc`                       | Remove the group filter, or close the palette |

When a search fails, the palette says so in a banner, and `Enter` tries again.

## Related

- [Dashboard](./dashboard.md): the sidebar, the top bar and the other keyboard shortcuts
- [App Launcher](./app-launcher.md)
- [The In-App Manual](./in-app-manual.md)
