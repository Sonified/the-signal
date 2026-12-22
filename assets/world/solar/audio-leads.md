# Audio leads for the solar-system flight

Read this first: **none of this is sound in air.** Space has no air at these densities. Every clip below is a recording of electric or magnetic wave fields, radio emissions, or the electrical pops of dust hitting an antenna, converted to something a speaker can play. Some are played at the original frequency (an "audification" of a waveform the instrument already measured at audio rates), some are slowed down or shifted down in pitch, and some are compressed in time. Each entry says which. The University of Iowa group says this plainly on its own site, and the talk should too.

Lengths are in minutes. Checked with ffprobe: duration, format, channels, and that the audio is not silent. **Nobody has listened to these in this session**, so say so before relying on one for a cue.

## Downloaded (six clips, 2.8 MB, in `audio/`)

All six are hosted by NASA, so the credit names NASA. Rebuild with `tools/solar-data/fetch-audio.sh`. Five are the soundtracks of NASA/JPL Photojournal videos (the picture is dropped, the audio re-encoded to mp3 so no NASA insignia travels with it); one is an mp3 NASA Goddard hosts.

Terms for all six: NASA media usage guidelines, https://www.nasa.gov/nasa-brand-center/images-and-media/ . NASA content may be used without asking if it does not imply NASA endorsement, and NASA should be acknowledged as the source. The NASA insignia is not free to use; none is in these files.

| File | What it is | Length (min) | Format | Source page | Required credit |
|---|---|---|---|---|---|
| `cassini-rpws-2016-12-18-ring-plane-crossing.mp3` | Cassini RPWS, orbit 253, ring-plane crossing 2016-12-18 (ring-grazing orbits). Dust grains hitting the antennas vaporise into small plasma clouds; each makes an electrical pop. Heard as crackle that swells at the crossing. The spectrogram runs 0 to 10 kHz; the page does not state any speed change. | 1.30 | mp3, 44.1 kHz, stereo | https://science.nasa.gov/photojournal/the-sound-of-science-comparison-of-cassini-ring-crossings/ (PIA21446, top panel; video file `PIA21446_figA_RPWSRev253RPX_h264.mov`) | NASA/JPL-Caltech/University of Iowa |
| `cassini-rpws-2017-04-26-gap-dive-big-empty.mp3` | Cassini RPWS, orbit 271, first dive between the rings and Saturn, 2017-04-26. Almost no dust hits (the grains there are too small to make a measurable pulse), so this is mostly plasma wave noise and a few whistles. The contrast with the clip above is the story. | 0.83 | mp3, 44.1 kHz, stereo | same page, PIA21446, bottom panel (`PIA21446_figB_RPWSRev253RPX_h264.mov`; the file name says Rev253 but the frame reads "Orbit 271 Ring Plane Crossing, April 26, 2017") | NASA/JPL-Caltech/University of Iowa |
| `juno-waves-2016-06-24-bow-shock.mp3` | Juno Waves recording of the bow shock crossing outside Jupiter's magnetosphere, 2016-06-24, about 2 hours of data. Radio and plasma wave fields shifted into hearing range and compressed in time. | 0.28 | mp3, 44.1 kHz, mono | https://photojournal.jpl.nasa.gov/catalog/PIA20753 (video `PIA20753_jno-bshock-16-176-0700-0900-blk.mp4`) | NASA/JPL-Caltech/SwRI/Univ. of Iowa |
| `juno-waves-2016-08-27-auroral-radio.mp3` | Juno Waves, "Jovian kilometric emissions", radio from Jupiter's auroras, 2016-08-27. 7 to 100 kHz shifted down to audio and 13 hours squeezed into about 25 seconds. Trimmed from a 1.17 min video that holds silence before and after. | 0.41 | mp3, 44.1 kHz, stereo | https://photojournal.jpl.nasa.gov/catalog/PIA21037 (video `PIA21037_JPL-20160901-JUNOf-0004-180.mp4`) | NASA/JPL-Caltech/SwRI/Univ. of Iowa |
| `juno-waves-2021-06-07-ganymede-flyby.mp3` | Juno Waves during the close Ganymede flyby, 2021-06-07. Radio emissions frequency-shifted into hearing range and shortened (Waves data is edited onboard). A jump to higher frequencies near the middle marks entry to a different region of Ganymede's magnetosphere. Not the bow shock. | 0.82 | mp3, 44.1 kHz, mono | https://photojournal.jpl.nasa.gov/catalog/PIA25030 (video `PIA25030.mov`) | NASA/JPL-Caltech/SwRI/Univ. of Iowa |
| `van-allen-probes-emfisis-chorus.mp3` | Dawn chorus at Earth: rising chirps from the EMFISIS magnetic search coils on NASA's Van Allen Probes. Chorus is a plasma wave in the radiation belts, already at audio frequency, so it plays near original pitch. | 0.19 | mp3, 44.1 kHz, stereo | https://www.nasa.gov/missions/mms/nasa-listens-in-as-electrons-whistle-while-they-work/ (file https://www.nasa.gov/wp-content/uploads/2017/07/chorus.mp3) | NASA/University of Iowa |

## Saturn: dust and ring particles

- **Dec 18 2016 and Apr 26 2017 clips:** downloaded, above. Same Cassini RPWS team (University of Iowa, radio and plasma wave science). Context: https://science.nasa.gov/resource/the-sound-of-science-comparison-of-cassini-ring-crossings/ and the JPL story "Cassini Finds 'The Big Empty' Close to Saturn".
- **Same two events at the University of Iowa, longer and with the licence stated:** Apr 26 2017 "Audio from The Big Empty near Saturn", mp3 (0.67 min), wav, spectrogram and avi at https://space-audio.org/cassini/rev271rpx/ (file `cas-Rev271-RPXNG-10kHz-17-116-085820-0901.mp3`). Licence on that page: Creative Commons Attribution 3.0 Unported. Credit: "Original space audio recordings provided courtesy of NASA and The University of Iowa. https://space-audio.org/" plus the CC BY notice. I found no separate Iowa page for the Dec 18 2016 crossing.
- **D ring crossing 2017-05-28 (Cassini's first through the D ring, with the high-gain antenna as shield):** NASA Photojournal PIA21620, https://photojournal.jpl.nasa.gov/catalog/PIA21620 , credit NASA/JPL-Caltech/University of Iowa. The page links a "movie with audio" (`PIA21620_moviewithaudio.avi`) that returned 404 when fetched, so not downloaded. Lead only.
- **Earlier ring-plane crossings, Saturn orbit insertion 2004-07-01:** two wav files (0.33 and 0.35 min) at https://space-audio.org/cassini/ring-plane/ (`download/first_rpxing_15_sh.wav`, `download/second_rpxing_8_sh.wav`). The page footer says "All rights reserved" while the site-wide notice at https://space-audio.org/citation.html grants use with the credit above (CC BY 4.0). Unclear which governs this page, so lead only.
- **Voyager 2, Saturn ring-plane crossing, 1981-08-26:** Voyager 2's plasma wave instrument recorded a burst of impulses at the crossing (about 2.9 Saturn radii, near 04:18 UTC), read as ring-particle impacts (Scarf, Gurnett, Kurth, Poynter, Science 215, 1982). I found **no clip of the crossing alone**. The Iowa group published the whole encounter, 1981-08-24 to 09-07, as a video: https://www.youtube.com/watch?v=Mq3_LS1OakU ("Voyager 2 PWS Saturn Encounter audio"). Length not confirmed (it covers two weeks of data). Terms not read on YouTube; Iowa's Voyager pages use CC BY 3.0. The data are public: NASA PDS Planetary Plasma Interactions node, Voyager PWS volumes (https://pds-ppi.igpp.ucla.edu/). Voyager's wideband receiver samples the antenna at 28,800 samples per second, so this is an audification, not a recording of sound.
- **Voyager 1 Saturn encounter 1980-11-12/13:** https://www.youtube.com/watch?v=t3oi0_43E3Q (Iowa).

## Jupiter

- **Downloaded:** bow shock 2016-06-24, auroral radio 2016-08-27, Ganymede flyby 2021-06-07 (above).
- **More Juno Waves clips, University of Iowa, all CC BY 3.0, mp3 and wav, credit "Original space audio recordings provided courtesy of NASA and The University of Iowa. https://space-audio.org/"** (the NASA video versions credit NASA/JPL-Caltech/SwRI/Univ. of Iowa). Index: https://space.physics.uiowa.edu/plasma-wave/juno/audio/
  - Magnetopause crossing 2016-06-25 (day 177 in the file name), trapped continuum radiation, 0.23 min: `.../juno/audio/201606/jno-mpause-16-177.mp3` (NASA copy: PIA20754)
  - "Musical tones" from perijove 4, 2017-02-02, near-pure tones in Jupiter's ionosphere, slowed about 60 times, 2.05 min, 1.9 MB: `.../201702/jno-PJ4-Elo-17-033-1248-1250-slow.mp3`
  - Europa flyby 2022-09-29, plasma density changes, 0.20 min: `.../202209/jno-E45-LFRH-22-272-0836-1006-1st-try-Matlab-modified.mp3`
- **Voyager at Jupiter, University of Iowa, CC BY 3.0:**
  - Voyager 2 arrival, 1979-07-02, near the bow shock, "unmodified, at original frequency", 27 minutes, mp3 12.9 MB (over the size limit): https://space.physics.uiowa.edu/voyager/V2PWS_Jupiter_1979-07-02T1556-1645.mp3 , page https://space.physics.uiowa.edu/plasma-wave/voyager/v2pws_jupiter_arrival.html . Contains an onboard 2.4 kHz interference tone from the spacecraft power system; the page says so.
  - Voyager 1 closest-approach day, 1979-03-05, 266 minutes (4 h 26 min), mp3 128 MB: https://space.physics.uiowa.edu/voyager/V1PWS_Jupiter_1979-03-05T0000-2359.mp3 , page https://space.physics.uiowa.edu/plasma-wave/voyager/v1pws_jupiter_flyby.html . "Telephone quality", 4-bit samples.
  - Short Voyager 1 clips from Don Gurnett's selection, https://space-audio.org/sounds/ : Jupiter bow shock 1.54 min (`JupiterBowShock/jovbow.mp3`), Jupiter whistlers 0.28 min (`JupiterWhistlers/jwhist.mp3`), Jupiter chorus 0.97 min (`JupiterChorus/jov-chor.mp3`). The page footers say "All rights reserved"; the site notice says CC BY 4.0 with credit. Lead only because the two disagree.

## Dawn chorus at Earth

- **Downloaded:** NASA-hosted Van Allen Probes EMFISIS chorus (above). Same NASA page also hosts whistlers (`.../2017/07/whistler.mp3`, 0.9 MB), plasmaspheric hiss (`hiss.wav`, 0.4 MB), and `.../2022/02/plasmawaves-chorus.mp3` (0.18 min). Credit NASA/University of Iowa.
- **"Earth's Song", the 2012-09-05 recording that went public:** NASA SVS https://svs.gsfc.nasa.gov/11073 , video with the audio (5.7 MB mp4). Credit line the page asks for: "Science@NASA and NASA's Goddard Space Flight Center". Not downloaded: the file is over the size cap and I did not want a second chorus clip of the same kind.
- **University of Iowa EMFISIS archive, CC BY (the site notice is CC BY 4.0, individual pages say "All rights reserved"):** Earthsong, 0.39 min, https://space.physics.uiowa.edu/plasma-wave/rbsp/audio/201209/VanB20120905T03.mp3 ; "Springtime Chorus" 2014-03-02, 0.77 min, `.../201403/VanA-2014-03-02_064011-064348.mp3`; showcase https://space.physics.uiowa.edu/plasma-wave/rbsp/audio/showcase.html ; "everything" archive of stereo mp3 for the whole mission linked from https://space.physics.uiowa.edu/plasma-wave/rbsp/audio/ .
- **Older, from space:** Injun 3 chorus (1960s), 0.31 min, https://space-audio.org/sounds/EarthChorus/earchor.mp3 .
- **Ground recordings:** Stephen McGreevy's natural radio, hosted by Iowa: https://space.physics.uiowa.edu/plasma-wave/mcgreevy and the Internet Archive "Auroral Chorus" albums (https://archive.org/details/auroral_chorus_2_cd). A dawn chorus recorded in Oregon in 1993 (`ORECHORS.WAV`, 0.57 min) is listed there. **Terms not read; these are a private recordist's work and probably not free to reuse.** Ask first. These are radio receivers on the ground (VLF, a few kHz), so also not sound in air.

## MMS (Magnetospheric Multiscale)

- **No published MMS audio from NASA or the FIELDS team turned up.** NASA's CDAWeb has offered audified versions of spacecraft data as a standard product since 2019 (Goddard Space Physics Data Facility, https://cdaweb.gsfc.nasa.gov/); MMS FIELDS search-coil and magnetometer data are in it, but I did not pull a clip.
- **MMS auralization, ICAD 2024:** Kristina Collins, Robert Alexander, Jaye Verniero, Robert Candey, "Auralization of Magnetic Multiscale Satellite Data". Four audified magnetometer streams placed spatially where the four spacecraft sit, binaural for headphones. Zenodo record 13738089 (https://doi.org/10.5281/zenodo.13738089), licence CC BY 4.0, includes the 27.9 MB video `MMS Auralization (ICAD 2024).mp4` and a short abstract pdf. Over the size cap, so not downloaded; it is Robert's own work, so credit as the authors.
- **MMS dawn chorus:** see "Already on this Mac" (below).

## Already on this Mac (read only, not copied)

Searched `space-weather-audio`, `soundscience`, `psp-audification-greatest-hits`, `MEG-audification`, `sonify` for audio files (136 found; `soundscience` has none). Matches to the places in the flight:

| Path (under `/Users/robertalexander/GitHub/`) | Length (min) | Format | What |
|---|---|---|---|
| `sonify/audio/mp3/TRIMMED_SHORTER_MMS1_SCM_BRST_L2_Dawn_Chorus.mp3` (same file in `sonify/dist/audio/mp3/`) | 0.50 | mp3, 22.05 kHz | **MMS1 search-coil magnetometer, burst-mode level 2: dawn chorus.** An audification of MMS data, the one clip on the Mac that is MMS and chorus at once. |
| `space-weather-audio/tools/gap_test_wavs/multitest_MMS1_EDP_Fast_-_Operational_gaps.wav` | 0.49 | wav, pcm 16-bit, 44.1 kHz | MMS1 electric field (EDP fast survey) used to test gap filling. A test file, not a showpiece. |
| `sonify/audio/wavetables/periodic_waves.json` | n/a | wavetables | Not a clip: holds `WT_MMS_MAG_Dawn_Chorus_1..3`, wavetables cut from MMS magnetometer dawn chorus. |
| `space-weather-audio/Xueling-HARP-drive-download-20260427T214641Z-3-001/themis_the_20110224_1600_to_20110224_2100_*` and `themis_the_20130405_1700_to_20130406_0200_*` (18 wav files: audify and sonify "chirp" versions at 11, 22, 44.1 kHz) | 0.01 to 0.23 | wav, 16-bit | THEMIS ground magnetometer station "THE", ground-based chirps. Looks like ground magnetic pulsation data, not spacecraft chorus. Origin from file names only. |
| `psp-audification-greatest-hits/audio/Venus_Flyby4_2021_02_20_1955_to_2040_Mag_Bn_Cleaned_Shortened.mp3` | 0.28 | mp3, 22.05 kHz | Parker Solar Probe magnetometer at its 2021 Venus flyby. Venus is on the way out from Earth, so possibly useful; not asked for. |

Nothing on the Mac is from Cassini at Saturn, Juno at Jupiter, or Voyager. The `space-weather-audio` GOES, EMIC and PSP files are Earth-orbit and solar-wind audifications, not matched to the stops.

## Terms still unclear (so lead, not download)

- University of Iowa pages that say "All rights reserved" in the footer while the site notice says CC BY 4.0 (space-audio.org/citation.html). Pages with their own "freely licensed under CC BY 3.0" line (the Juno clips, Cassini Rev 271, the Voyager Jupiter pages) are clear.
- Stephen McGreevy's recordings (see above): terms not read.
- YouTube copies: the platform's terms, not the licence of the recording.
