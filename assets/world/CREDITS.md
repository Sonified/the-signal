# World scene assets: sources and credits

Everything under `assets/world/` is public domain or openly licensed. Each folder's own `meta.json` (and `event.json`) carries its source, licence and credit as well. Add a section here for every new folder.

## globe/

`color.jpg` (8192 x 4096), `color-4096.jpg`, `color-2048.jpg`: the globe's day colour texture, equirectangular, longitude -180 at the left edge, north up.

- **Image:** NASA Visible Earth, "The Blue Marble: Land Surface, Ocean Color and Sea Ice" (image record 57730, the 2002 Blue Marble series), the 8192 x 4096 release.
- **Credit:** NASA Goddard Space Flight Center Image by Reto Stöckli (land surface, shallow water, clouds). Enhancements by Robert Simmon (ocean color, compositing, 3D globes, animation). Data and technical support: MODIS Land Group; MODIS Science Data Support Team; MODIS Atmosphere Group; MODIS Ocean Group. Additional data: USGS EROS Data Center (topography); USGS Terrestrial Remote Sensing Flagstaff Field Center (Antarctica); Defense Meteorological Satellite Program (city lights).
- **Licence:** NASA imagery is not copyrighted in the United States; NASA asks for credit as above.
- **How it got here:** copied from the HEARTS Earth (`HEARTS/earth/textures/Albedo-8192.jpg`, its `_originals/Albedo.jpg` byte for byte). That Earth is built on Franky Hung's threejs-earth (github.com/franky-adl/threejs-earth, MIT for the code), whose README names this NASA Visible Earth Blue Marble image as the source of its Albedo texture. The smaller sizes are made by `tools/world-data/globe-sizes.sh` (macOS `sips`).
- **Checked:** the README's attribution (read 2026-12-11), and the file's size and look against the Blue Marble release. The Visible Earth page itself now redirects to science.nasa.gov, so the credit line above is the series' published credit, not re-read from the live page.

No night-lights, cloud or star textures are used. The stars the Globe part can draw are generated in its shader.

## solar/

The small solar-system model: planet colour maps, Saturn's ring strip, the MMS spacecraft model, six audio clips, and the orbit data. Rebuild from nothing with `tools/solar-data/README.md`. The owner prefers NASA credit, so every item below uses a NASA or NASA/JPL source where one exists. **"NASA-only" means the required credit line names NASA (and any NASA-funded team in it) and no one else.** Terms for everything marked NASA: NASA media usage guidelines, https://www.nasa.gov/nasa-brand-center/images-and-media/ (free to use, acknowledge NASA as the source, do not imply endorsement; the NASA insignia is not free to use and none is in these files).

### Colour maps (2048 x 1024 JPEG, equirectangular, north up)

| File | Exact credit line | NASA-only? | Source and what was done |
|---|---|---|---|
| `mercury.jpg` | NASA/Johns Hopkins University Applied Physics Laboratory/Carnegie Institution of Washington | Yes (NASA first; the MESSENGER teams) | PIA17386 "Enhanced Color Mercury Map", via https://images.nasa.gov . **Modified:** the enhanced false colour pulled back to about 22 percent and tinted brown-grey, polar no-data rows blended out. Mercury is not this blue in life. |
| `venus.jpg` | NASA/JPL-Caltech | Yes | NASA 3D Resources "Venus" image texture, https://science.nasa.gov/3d-resources/venus/ : stitched from Magellan radar imagery, gaps filled with a global texture, from the JPL/Caltech planetary maps. Upscaled only. **A radar-colourised surface**, not what the cloud-covered planet looks like. The page gives no credit line of its own. |
| `moon.jpg` | NASA's Scientific Visualization Studio (data: Lunar Reconnaissance Orbiter Camera, Arizona State University) | Yes | SVS 4720 "CGI Moon Kit", https://svs.gsfc.nasa.gov/4720 , `lroc_color_poles_2k.tif` (2019 colour map, centred on 0 degrees longitude). SVS asks for "NASA's Scientific Visualization Studio"; the page was down when read, so the credit is from the SVS record's data. |
| `mars.jpg` | NASA/Jet Propulsion Laboratory & Caltech | Yes | NASA 3D Resources "Mars Image Texture", https://science.nasa.gov/3d-resources/mars/ : from Viking images processed at the USGS. Upscaled only. |
| `jupiter.jpg` | NASA/JPL/Space Science Institute | Yes (NASA/JPL, then the Cassini imaging team) | PIA07782 "Cassini Best Maps of Jupiter Cylindrical Map", via https://images.nasa.gov . True-colour map from Cassini's flyby. Duplicate wrap column removed. The poles are grey fill (not imaged). |
| `saturn.jpg` | NASA/JPL-Caltech (colour from NASA/JPL/Space Science Institute, Cassini) | Yes | NASA 3D Resources "Saturn" image texture, https://science.nasa.gov/3d-resources/saturn/ . **NASA labels this map "Fictional"**: an artist-made banded map, not a data mosaic. **Modified:** its light-and-dark kept, colour replaced by the mean colour of the lit disc in Cassini's natural-colour portrait PIA06193, because the original is far too orange. No NASA data map of Saturn exists in this form. |
| `uranus.jpg` | NASA/JPL-Caltech | Yes | PIA18182 "Uranus as seen by NASA Voyager 2". **Not a map.** Voyager 2 saw an almost featureless planet, so this is a flat cyan sampled from the brightest 12 percent of the lit disc with a faint polar brightening. |
| `neptune.jpg` | NASA/JPL | Yes | PIA01492, Voyager 2 full-disc Neptune. **Not a map.** Latitude-band colours measured on the photo (limb darkening removed, sub-observer latitude about -30 degrees assumed) and spread evenly round the planet. No Great Dark Spot. |
| `neptune-davis.jpg` | Don Davis & JPL/Caltech | **No** (names the artist) | NASA 3D Resources "Neptune" image texture, https://science.nasa.gov/3d-resources/neptune/ : **"Fictional"**, created by Don Davis with cloud features. Shipped only as a better-looking alternative to `neptune.jpg`; use it only with this credit line. |

### Saturn's ring strip

`saturn-ring.png`: 2048 x 16 RGBA. Column 0 is the C ring inner edge (74,658 km), the last column the A ring outer edge (136,775 km), linear in radius (radii from the NASA Saturnian Rings Fact Sheet, https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html). Read along the lit ansa of PIA06193, "The Greatest Saturn Portrait ... Yet", a 126-image Cassini natural-colour mosaic. Scale set from the F ring tip (140,180 km) and checked against the Encke gap and the ring edges. Alpha is the ring's brightness, so gaps are clear and the dim C ring is translucent. **Credit: NASA/JPL/Space Science Institute. NASA-only: yes.**

### MMS spacecraft model

`solar/mms/mms-a.glb` (328 KB, one mesh, no materials) and `solar/mms/mms-b.glb` (1.2 MB, named materials, no embedded images, so no logos). glTF 2.0 from Blender.

- **Source:** NASA 3D Resources, https://science.nasa.gov/3d-resources/magnetospheric-multiscale-mms-a/ and `.../magnetospheric-multiscale-mms-b/`; the collection is also at https://github.com/nasa/NASA-3D-Resources .
- **Credit:** "NASA/Walter K. Feimer" (A), "NASA/Christopher R. Meaney" (B), as the pages list them under Source. **NASA-only: yes.**
- **Terms:** the repository README says "These assets are free and without copyright" and points to the NASA media usage guidelines above. The model pages carry no separate licence.

### Audio (six clips in `solar/audio/`)

Details and the lead list: `solar/audio-leads.md`. All six are **NASA-hosted**, and all are plasma wave or radio data played through a speaker, not sound in air.

| File | Exact credit line | NASA-only? |
|---|---|---|
| `cassini-rpws-2016-12-18-ring-plane-crossing.mp3`, `cassini-rpws-2017-04-26-gap-dive-big-empty.mp3` | NASA/JPL-Caltech/University of Iowa | Yes (NASA-funded instrument team; the credit names NASA/JPL) |
| `juno-waves-2016-06-24-bow-shock.mp3`, `juno-waves-2016-08-27-auroral-radio.mp3`, `juno-waves-2021-06-07-ganymede-flyby.mp3` | NASA/JPL-Caltech/SwRI/Univ. of Iowa | Yes (same reasoning) |
| `van-allen-probes-emfisis-chorus.mp3` | NASA/University of Iowa | Yes |

Sources: NASA Photojournal PIA21446, PIA20753, PIA21037 and PIA25030 (the audio track of each video kept and re-encoded to mp3, the picture dropped; the auroral clip trimmed to its 24.8 s of sound); NASA Goddard "NASA Listens in as Electrons Whistle While They Work", https://www.nasa.gov/missions/mms/nasa-listens-in-as-electrons-whistle-while-they-work/ . The same recordings also exist at the University of Iowa (space-audio.org, Creative Commons Attribution 3.0 or 4.0, credit "Original space audio recordings provided courtesy of NASA and The University of Iowa. https://space-audio.org/"). That credit is **not NASA-only**; the NASA-hosted copies above were used so that it would be.

### Orbit and physical data

- Planet elements and rates: JPL Solar System Dynamics, "Approximate Positions of the Planets", https://ssd.jpl.nasa.gov/planets/approx_pos.html , Table 1, valid 1800 AD to 2050 AD (E.M. Standish and J.G. Williams, 1992, published by JPL with permission). Transcribed by `tools/solar-data/build-bodies.mjs` from the saved page, not retyped.
- Position check: JPL Horizons API, https://ssd.jpl.nasa.gov/api/horizons.api , queries in `solar/position-check.json`. Europa Clipper path: the same API, query in `solar/europa-clipper-flyby.json`.
- Radii, obliquities, rotation periods: NASA GSFC Planetary Fact Sheets, https://nssdc.gsfc.nasa.gov/planetary/factsheet/ (read 2026-12-11).
- MMS orbit and formation: Williams, Palmer, Ottenstein and Santhosh (NASA Goddard), SpaceOps-2025 paper 250, https://ntrs.nasa.gov/citations/20250002439 ; NASA, https://science.nasa.gov/science-research/heliophysics/mms-mission-turns-10/ and https://www.nasa.gov/feature/goddard/nasas-mms-spacecraft-achieve-tightest-flying-formation-ever .

## kilauea/ and quake/ (map patches)

Sharper map patches for the flights to the earthquake and to Kilauea. Each folder `<place>/<level>/` holds `color.jpg`, `height.png` and `meta.json` (the meta file has the full source, licence, credit and `imageDate`); `quake/event.json` holds the earthquake record. Everything is made by `tools/world-data/` (see its README for the one command that rebuilds it). Levels: kilauea `wide` (2000 km), `near` (170 km, the whole island), `close` (30 km), `crater` (6 km); quake `wide` (2000 km), `near` (100 km). The quake is a placeholder, the 2011 Tohoku earthquake.

- **Earthquake record (`quake/event.json`):** USGS Earthquake Hazards Program, ComCat catalog, event `official20110311054624120_30`, https://earthquake.usgs.gov/fdsnws/event/1/query?eventid=official20110311054624120_30&format=geojson . Public domain. Credit: U.S. Geological Survey.
- **Kilauea coordinates:** USGS The National Map Gazetteer (GNIS), "Halemaʻumaʻu Crater", 19.406643 N, 155.283542 W (`tools/world-data/places.json`). Public domain. Credit: U.S. Geological Survey.
- **Colour, `wide` (both places), quake `near`:** NASA Blue Marble: Next Generation with shaded relief and bathymetry (MODIS composite, August 2004, 500 m), served by NASA GIBS (layer `BlueMarble_ShadedRelief_Bathymetry`). NASA content is not copyrighted; NASA asks for credit. Credit: NASA Earth Observatory, Blue Marble: Next Generation (Reto Stöckli); imagery via NASA GIBS, part of NASA's Earth Science Data and Information System (ESDIS). Checked: NASA Earthdata data use policy and the NASA Earth Observatory Blue Marble page (read 2026-12-11). The Earth Observatory page names no licence and does not name the bathymetry source.
- **Colour, kilauea `near`:** NASA Landsat WELD annual true-colour composite, cloud-free, 30 m, imagery of about 1999-2000, via NASA GIBS (layer `Landsat_WELD_CorrectedReflectance_TrueColor_Global_Annual`); open sea beyond about 6 km from land is Blue Marble. NASA data, credit as above (Landsat is a NASA/USGS mission). Date: before the 2018 collapse.
- **Colour, kilauea `close`:** Sentinel-2 L2A true colour (10 m), per-pixel median of 40 cloud-masked scenes, 2025-12-11 to 2026-12-11, read from the Sentinel-2 COGs on AWS Open Data through the Earth Search STAC catalog (https://earth-search.aws.element84.com/v1). Copernicus Sentinel data are free, full and open (EU Regulation 1159/2013). **Credit: "Contains modified Copernicus Sentinel data 2025-2026".** This is the only colour image that is not NASA or USGS. It was chosen because the USGS and NASA sources for this scale are clearly worse (see below). Date: after 2018.
- **Colour, kilauea `crater`:** USGS The National Map orthoimagery (USGSNAIPPlus image service), USDA NAIP aerial photography, 1 m, acquired 2011-01-11 (from the footprint catalog). Public domain. Credit: USGS, USDA, The National Map: Orthoimagery (NAIP). Date: before the 2018 collapse, so Halemaʻumaʻu is shown as the small pit it was, not as it is now. Contrast-stretched, and the exposure of a 60-pixel strip along the top edge matched to the rest.
- **Why not USGS NAIP for `close`:** the 2011-2013 mosaic over the summit and upper rift zones has a large field of cumulus clouds with shadows, and photos of very different exposure meeting along straight seams. NASA WELD at `close` scale would be 30 m, about four times coarser than the 7 m grid.
- **Height, `wide` (both places) and quake `near`:** NOAA NCEI ETOPO 2022, 15 arc-second global relief model (land and sea floor), https://www.ncei.noaa.gov/products/etopo-global-relief-model . US Government work; the NCEI page states no use restriction. Credit: NOAA National Centers for Environmental Information. 2022: ETOPO 2022 15 Arc-Second Global Relief Model. NOAA NCEI. DOI:10.25921/fd45-gt74 . Fetched as the 15-degree netCDF tiles from https://www.ngdc.noaa.gov/thredds/fileServer/global/ETOPO2022/15s/15s_surface_elev_netcdf/ . Elevations are relative to the EGM2008 geoid. The quake `near` sea floor is no sharper than 460 m: open ocean has no finer public data here.
- **Height, kilauea `near`, `close`, `crater`:** USGS 3DEP bare-earth DEM from The National Map (https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer) over land, 1 m lidar (project `HI_Hawaii_Island_Lidar_NOAA_2017`) where it exists and 10 m elsewhere, joined at the shore to ETOPO 2022 for the sea floor. Public domain. Credit: 3DEP data courtesy of the U.S. Geological Survey. The survey is a 2017 project and the crater floor in it sits near 1,025 m, so it shows the pre-2018 crater; this was inferred from the project name and that floor height, not read from the survey's metadata.
- **Not used:** EOX Sentinel-2 cloudless mosaics (only the 2016 and 2017 editions are CC BY; Hawaii is cloudy or empty in them, and the other years are CC BY-NC-SA); the AWS "terrarium" terrain tiles (a third-party assembly, replaced by the NOAA and USGS originals above); the NOAA NCEI global DEM mosaic image service (terms not stated).
