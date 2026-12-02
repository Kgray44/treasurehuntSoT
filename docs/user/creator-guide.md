---
title: Creator guide
audience: creator
status: current
canonical_for: creator-guide
last_reviewed: 2026-10-31
---

# Creator guide

In the Spatial Library candidate, choose **Expand ↗** from the compact Studio
Library for a larger browsing view. Search, filters and the selected item carry
between both views. Source, Show and Sort sit above the desktop gallery; open
**Filters** on a phone. Select a physical asset's **Place in Scene** action, then
choose a clear room surface in the viewport; Cancel leaves the Scene as it was.
If a saved physical assembly has additional parts, Library asks for reviewed
placement and leaves the Scene unchanged.
Use Scene Manager to create a Scene from an Environment or duplicate a Scene.
Published and installed content retain their separate permissions. This
expanded view remains in qualification.

Creator Studio is where you build a Chronicle. Create or choose a Chronicle, then use Chronicle Details, story blocks, locations, media, artifacts, and editions to shape the experience. Published editions stay unchanged so active Voyages can rely on them.

The [Spatial Assistant candidate guide](spatial-assistant.md) describes reviewed natural-language spatial proposals. Its shared Studio integration and visual acceptance remain pending.

The [Spatial Studio candidate guide](../../Development_Docs/Projects/Project_Parallax/Spatial_Studio_Guide.md) covers private Library saves and the guided Community submission path for eligible assets, Environments, Scenes, procedural Effects and owned Compositions. Package review lists the resolved effects, behavior rules and animation tracks before submission. Released local animation tracks are retained; placed reusable assets need verified source licenses and pinned package dependencies before publication. Community review and approval are separate from saving a working draft; this unmerged candidate is still in qualification.

An installed Community Asset or Composition stays pinned and read-only in your Library. If its license permits modification, you can add a credited copy to a separate private Scene. A restricted license leaves that Scene-copy action unavailable; the original installation does not change.

The SC-07A candidate also supports an older saved Library Asset that has no generated reusable marker: after release approval and installation, **Add credited copy** places its self-contained content in a private Scene and keeps the installed source pinned. Content with unresolved media, private room binding or placed-source rights remains blocked.

The current Spatial Studio candidate keeps released Environment references exact.
Editing room features from a Scene with a released Environment opens **Save as new**
for an independent Environment copy. Edit that copy, then deliberately apply the
desired Environment to the Scene. Copying or editing the source does not change
other Scenes or their released geometry. This compatibility increment remains in
qualification; it does not establish phone calibration or reconstruction accuracy.

In this candidate, an Environment remains in use while either a working Scene or
an earlier released Scene references it. Changing a Scene's working copy does not
remove references retained by its immutable releases. The combined Library
presentation remains in verification.

## Build your story

Choose **Create Chronicle** in your Studio Library. **Create Manually** opens
a real **Untitled Chronicle** draft directly in the editor. **Create with AI**,
**Adapt a Story**, and **Start from a Template** show **Coming soon** while those
whole-Chronicle workflows are unavailable. Reusable Chapter templates remain
available inside an existing Chronicle.

Select the title in the editor header to rename it. Press Enter or choose
**Apply title** to apply the edit, or Escape to cancel. **Chronicle Details**
opens its address, subtitle, descriptions, cover selection, theme, visibility,
player limits, duration, and content warnings without leaving the editor.
Upload cover images through **Assets**, then select the image in Details.
Renaming the title keeps the address unless you edit the address separately.

Edits use normal autosave and Undo/Redo. **Save details** saves explicitly;
check the visible save status before leaving. A failed save keeps your edits
available for retry. If another window saved a newer draft, review the comparison
before deciding whether to load it; cancelling keeps your current edits.
You can leave ordinary metadata incomplete while writing. Validation and the
publication review still decide whether the Chronicle is ready to publish.

Select a Story Block to open its Inspector. **Guided** mode focuses on the next authoring step, **Detailed** shows the available controls, and **Engineering** offers advanced information for experienced Creators. Choose destinations by their chapter and block title, then use the visual editor to build the available conditions.

You can save a Passage, fragment, or Chapter as a private reusable item. Before inserting it into a draft, Studio shows a preview. Undo and Redo treat the insertion as one normal edit.

## Author a Living Chart

Open **Living Chart** in a Chronicle draft. Add a real or virtual Worldspace, select its map, then place locations and draw routes on the chart or enter coordinates. The map and inspectors edit the Chronicle draft through normal autosave, Undo, and Redo. A real Worldspace uses latitude and longitude; a virtual Worldspace uses its own image or local coordinate system. The map preview can show released, hidden, completed, and Captain-safe states.

Set location evidence and a location-free fallback before requiring a Player visit. Use the Landfall Story Blocks in Passages to reveal places, guide journeys, record observations, and make route choices. Run validation and use the field-test panel to record a source-bound synthetic or physical test receipt. A receipt becomes stale when the draft changes. Browser location is used only while a field test is open; raw observations are not kept in the receipt. External address and place search is currently unavailable; use coordinates or existing Chronicle locations.

A Living Chart Passage embeds the released interactive chart. A location observation requires arrival at its configured place before offering the observation prompt and normal response. Field walks require a saved draft and a selected physical waypoint. Saving or stopping a walk, changing the selected place or draft, leaving the panel, or backgrounding the tab stops browser location. Saving a receipt needs a connection; editing the draft marks earlier receipts stale.

## Review and publish

For an indoor or compact experience, use Living Chart's contextual controls to add an aligned floor/site map, label its level, and draw regions such as entrances, rooms, galleries, corridors or stairs. Associate a waypoint with its region and a route segment with the region it crosses. Coordinate controls support keyboard drawing. Keep private layouts inside the authorized Chronicle and review privacy findings before public publication.

New physical rooms and other contextual regions default to private geometry within the authorized Chronicle. Private layouts cannot be published publicly. Approximate privacy is suitable only for a broad site or compact outdoor area; fine room/floor/corridor targets need private geometry or an intentional public-exact classification. The floor image alignment control uses north-up rectangular geographic bounds.

Independent evidence settings describe separate checks, not repeated readings or story hints. A two-source broad physical target can combine foreground location with the Player's deliberate confirmation. Watchglass and game integration are not configured; stronger policies need real available checks or a readable fallback. Studio warns when providers cannot fulfill a policy and blocks an impossible policy without an effective fallback.

Natural landmarks use existing scenery. Select positive and negative images from your Chronicle's library, describe the view, and configure a readable observation or Captain fallback. Camera comparison supports a view aligned with these references; changed angle or lighting may need the fallback. Exact-object targets need an independent Location Observation or landmark pattern. GPS establishes the surrounding area but cannot identify an object. Optional foreground heading/motion hints assist test walks; sanitized receipts retain categories and region IDs, not raw streams or Player images.

Open **Versions**, then choose **Review and publish**. Save your draft, review the available readiness guidance, changes, media, and release notes, then confirm publication when everything is ready. A successful publication creates an immutable edition and offers the next available actions, such as previewing it or preparing a Voyage.

If publication cannot continue, your draft stays available for review and repair. Use only material you are authorized to handle, especially when importing or sharing private content.

Related: [Captain guide](captain-guide.md) and [accessibility](accessibility.md).

In the Sextant candidate, the enabled **Confirm private import** action keeps its brass background and readable ink while hovered. This visual correction still requires candidate experience qualification.

The Sextant candidate names the Living Chart inspector **Chart object inspector**. Its waypoint controls announce **Inspect waypoint** before the place name, distinguishing them from the same place on the map. This accessibility correction remains under candidate qualification.
