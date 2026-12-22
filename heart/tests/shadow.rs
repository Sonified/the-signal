//! The shadow: param timelines with no audio, answering `value` with the
//! protocol table's defaults and the node's own bounds.

use heart::protocol_gen::{Command, kind};
use heart::shadow::Shadow;

const SR: f32 = 48000.0;

fn create(s: &mut Shadow, id: u32, kind: u32, first_opt: f64) {
    let mut opts = [0.0; 8];
    opts[0] = first_opt;
    s.apply(id, Command::Create { kind, island: 0, opts });
}

#[test]
fn defaults_then_automation() {
    let mut s = Shadow::new(SR);
    create(&mut s, 1, kind::GAIN, 0.0);
    assert_eq!(s.value(1, 0, 0.0), 1.0);
    s.apply(1, Command::ParamSet { param: 0, time: 100.0, value: 0.0 });
    s.apply(1, Command::ParamLinear { param: 0, time: 200.0, value: 1.0 });
    assert_eq!(s.value(1, 0, 50.0), 1.0);
    assert_eq!(s.value(1, 0, 150.0), 0.5);
    assert_eq!(s.value(1, 0, 1000.0), 1.0);
}

#[test]
fn bounds_that_depend_on_the_context_or_the_node() {
    let mut s = Shadow::new(SR);
    // A biquad's frequency stops at Nyquist.
    create(&mut s, 1, kind::BIQUAD, 0.0);
    assert_eq!(s.value(1, 0, 0.0), 350.0);
    s.apply(1, Command::ParamSet { param: 0, time: 0.0, value: 30000.0 });
    assert_eq!(s.value(1, 0, 1.0), 24000.0);
    // A delay's time stops at its maxDelayTime, which defaults to 1 s.
    create(&mut s, 2, kind::DELAY, 2.0);
    create(&mut s, 3, kind::DELAY, 0.0);
    for id in [2, 3] { s.apply(id, Command::ParamSet { param: 0, time: 0.0, value: 5.0 }); }
    assert_eq!(s.value(2, 0, 1.0), 2.0);
    assert_eq!(s.value(3, 0, 1.0), 1.0);
    // An oscillator's frequency is bounded both ways.
    create(&mut s, 4, kind::OSCILLATOR, 0.0);
    s.apply(4, Command::ParamSet { param: 0, time: 0.0, value: -1e9 });
    assert_eq!(s.value(4, 0, 1.0), -24000.0);
}

#[test]
fn its_present_is_the_latest_frame_asked_about() {
    let mut s = Shadow::new(SR);
    create(&mut s, 1, kind::GAIN, 0.0);
    assert_eq!(s.value(1, 0, 1000.0), 1.0);
    // An event set before then moves up to it.
    s.apply(1, Command::ParamSet { param: 0, time: 500.0, value: 0.5 });
    assert_eq!(s.value(1, 0, 1000.0), 0.5);
    s.apply(1, Command::ParamTarget { param: 0, time: 0.0, value: 0.0, tau: 0.01 });
    let want = 0.5 * (-480.0f64 / 480.0).exp();
    assert!((s.value(1, 0, 1480.0) as f64 - want).abs() < 1e-6);
}

#[test]
fn what_it_does_not_know_is_nan() {
    let mut s = Shadow::new(SR);
    assert!(s.value(9, 0, 0.0).is_nan());
    create(&mut s, 1, kind::GAIN, 0.0);
    assert!(s.value(1, 1, 0.0).is_nan());
    s.apply(1, Command::Destroy);
    assert!(s.value(1, 0, 0.0).is_nan());
    s.apply(1, Command::ParamSet { param: 0, time: 0.0, value: 1.0 });
    assert_eq!(s.rejected, 1);
    assert_eq!(s.nodes(), 0);
}

#[test]
fn a_ramp_with_nothing_before_it_starts_at_the_call() {
    // A param nobody has read since frame 0 is ramped at frame 48000. Told
    // the present first, the shadow starts the ramp there, from the value it
    // holds, as Chrome does; untold, it would have started it back at 0.
    let mut s = Shadow::new(SR);
    create(&mut s, 1, kind::GAIN, 0.0);
    assert_eq!(s.value(1, 0, 0.0), 1.0);
    s.advance(48000.0);
    s.apply(1, Command::ParamLinear { param: 0, time: 96000.0, value: 0.0 });
    assert_eq!(s.value(1, 0, 72000.0), 0.5);
}

/// A planner books ahead of the clock, so a level's fade can have begun, as
/// far as the shadow knows, later than the moment the page next asks about.
/// Run backwards from its start the fade's formula grows without end: on
/// 2026-12-14 the clouds' level read back as f32::MAX, was written back as
/// the truth, and screamed. Before its start, a fade is where it starts.
#[test]
fn a_level_asked_about_before_its_fade_began_is_where_the_fade_starts() {
    let mut s = Shadow::new(44100.0);
    let at = |sec: f64| sec * 44100.0;
    create(&mut s, 1, kind::GAIN, 0.0);
    s.apply(1, Command::ParamSet { param: 0, time: at(1.0), value: 0.5 });
    s.apply(1, Command::ParamTarget { param: 0, time: at(30.0), value: 0.001, tau: 0.2 });
    assert!((s.value(1, 0, at(30.1)) - 0.3037).abs() < 0.001, "under way, ahead of the clock");
    for sec in [29.9, 29.0, 20.0, 10.0] {
        assert_eq!(s.value(1, 0, at(sec)), 0.5, "asked about {sec} s, the fade beginning at 30");
    }
    // a ramp the same, straight or exponential
    for exp in [false, true] {
        let id = 2 + exp as u32;
        create(&mut s, id, kind::GAIN, 0.0);
        s.apply(id, Command::ParamSet { param: 0, time: at(40.0), value: 0.5 });
        let (time, value) = (at(40.2), 0.001);
        s.apply(id, if exp { Command::ParamExp { param: 0, time, value } } else { Command::ParamLinear { param: 0, time, value } });
        s.value(id, 0, at(40.1));
        assert_eq!(s.value(id, 0, at(20.0)), 0.5, "a ramp, exponential: {exp}");
    }
}
