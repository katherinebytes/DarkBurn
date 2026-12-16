use super::{encode, err, safety, Link, Result, SeqCst};
use serde::Deserialize;
use tauri::{Manager, State};
#[derive(Deserialize)]
pub struct Layer {
    speed: f64,
    min: f64,
    power: f64,
    air: bool,
    color: u32,
    lines: Vec<Vec<[f64; 2]>>,
}
#[derive(Deserialize)]
pub struct Job {
    width: f64,
    height: f64,
    right: bool,
    bottom: bool,
    layers: Vec<Layer>,
}
#[derive(Default)]
struct Bytes(Vec<u8>);
impl Bytes {
    fn op(&mut self, v: &[u8]) {
        self.0.extend_from_slice(v)
    }
    fn num(&mut self, v: u64, n: usize) {
        for i in (0..n).rev() {
            self.0.push(((v >> (i * 7)) & 127) as u8)
        }
    }
    fn length(&mut self, v: f64) {
        self.num((v * 1000.).round() as u64, 5)
    }
    fn xy(&mut self, p: [f64; 2]) {
        self.length(p[0]);
        self.length(p[1])
    }
    fn power(&mut self, v: f64) {
        self.num((v * 163.83) as u64, 2)
    }
}
impl Job {
    fn point(&self, [x, y]: [f64; 2]) -> [f64; 2] {
        [
            if self.right { self.width - x } else { x },
            if self.bottom { self.height - y } else { y },
        ]
    }
    fn compile(&self) -> Result<Vec<u8>> {
        if !(10.0..=4000.).contains(&self.width)
            || !(10.0..=4000.).contains(&self.height)
            || self.layers.is_empty()
            || self.layers.len() > 32
        {
            return Err("Invalid job dimensions or layer count".into());
        }
        let mut all = [[self.width, self.height], [0., 0.]];
        let mut boxes = vec![];
        let mut count = 0;
        let mut distance = 0.;
        for l in &self.layers {
            if l.lines.is_empty()
                || !(0.01..=1250.).contains(&l.speed)
                || !(0.01..=100.).contains(&l.power)
                || !(0.0..=l.power).contains(&l.min)
            {
                return Err("Invalid operation parameters".into());
            }
            let mut bounds = [[self.width, self.height], [0., 0.]];
            for line in &l.lines {
                count += line.len();
                if count > 1_000_000 || line.len() < 2 {
                    return Err("Invalid path length".into());
                }
                for pt in line {
                    let xy = self.point(*pt);
                    for k in 0..2 {
                        let d = xy[k];
                        if !(0.0..=([self.width, self.height][k])).contains(&d) {
                            return Err("Point outside bed".into());
                        }
                        bounds[0][k] = bounds[0][k].min(d);
                        bounds[1][k] = bounds[1][k].max(d);
                        all[0][k] = all[0][k].min(d);
                        all[1][k] = all[1][k].max(d)
                    }
                }
                for seg in line.windows(2) {
                    distance += (seg[0][0] - seg[1][0]).hypot(seg[0][1] - seg[1][1])
                }
            }
            boxes.push(bounds)
        }
        let mut b = Bytes::default();
        b.op(&[0xd8, 0x10, 0xe6, 1, 0xf0, 0xf1, 2, 0, 0xd8, 0, 0xe7, 6]);
        b.xy([0., 0.]);
        for (k, i) in [(3, 0), (7, 1), (0x50, 0), (0x51, 1)] {
            b.op(&[0xe7, k]);
            b.xy(all[i])
        }
        b.op(&[0xe7, 4, 0, 1, 0, 1]);
        b.xy([0., 0.]);
        b.op(&[0xe7, 5, 0]);
        for (idx, l) in self.layers.iter().enumerate() {
            let j = idx as u8;
            b.op(&[0xc9, 4, j]);
            b.length(l.speed);
            for (code, p) in [(0x31, l.min), (0x32, l.power), (0x41, 0.), (0x42, 0.)] {
                b.op(&[0xc6, code, j]);
                b.power(p)
            }
            b.op(&[0xca, 6, j]);
            b.num(l.color as u64, 5);
            b.op(&[0xca, 0x41, j, 0]);
            for (code, i) in [(0x52, 0), (0x53, 1), (0x61, 0), (0x62, 1)] {
                b.op(&[0xe7, code, j]);
                b.xy(boxes[idx][i])
            }
        }
        b.op(&[0xca, 0x22, self.layers.len() as u8 - 1]);
        for key in [0x54, 0x55] {
            for j in 0..2 {
                b.op(&[0xe7, key, j]);
                b.length(0.)
            }
        }
        b.op(&[0xf1, 3]);
        b.xy([0., 0.]);
        b.op(&[0xf1, 0, 0, 0xf1, 1, 0, 0xf2, 0, 0, 0xf2, 1, 0, 0xf2, 2]);
        b.xy([self.width, self.height]);
        for (key, i) in [(3, 0), (4, 1), (6, 0)] {
            b.op(&[0xf2, key]);
            b.xy(all[i])
        }
        b.op(&[0xf2, 7, 0, 0xf2, 5, 0, 1, 0, 1]);
        b.xy(all[1]);
        b.op(&[0xea, 0, 0xe7, 0x60, 0]);
        for (key, i) in [(0x13, 0), (0x17, 1), (0x23, 0)] {
            b.op(&[0xe7, key]);
            b.xy(all[i])
        }
        b.op(&[0xe7, 0x24, 0, 0xe7, 8, 0, 1, 0, 1]);
        b.xy(all[1]);
        for (j, l) in self.layers.iter().enumerate() {
            b.op(&[
                0xca,
                1,
                0,
                0xca,
                2,
                j as u8,
                0xca,
                1,
                0x30,
                0xca,
                1,
                0x10,
                0xca,
                1,
                if l.air { 0x13 } else { 0x12 },
                0xc9,
                2,
            ]);
            b.length(l.speed);
            for key in [0x15, 0x16] {
                b.op(&[0xc6, key]);
                b.length(0.)
            }
            for (key, power) in [(1, l.min), (2, l.power), (0x21, 0.), (0x22, 0.)] {
                b.op(&[0xc6, key]);
                b.power(power)
            }
            b.op(&[0xca, 3, 1, 0xca, 0x10, 0]);
            for line in &l.lines {
                for (k, pt) in line.iter().enumerate() {
                    b.op(&[if k == 0 { 0x88 } else { 0xa8 }]);
                    b.xy(self.point(*pt))
                }
            }
        }
        b.op(&[0xeb, 0xe7, 0, 0xda, 1, 6, 0x20]);
        b.xy([distance / 1000.; 2]);
        b.op(&[0xd7]);
        Ok(b.0.into_iter().map(encode).collect())
    }
}
#[tauri::command]
pub fn rd_file(
    job: Job,
    guard: State<safety::Safety>,
    verify: safety::Verify,
) -> Result<tauri::ipc::Response> {
    let limits = safety::verify(&guard, &verify, false)?;
    validate_paths(&job, &limits, None)?;
    Ok(tauri::ipc::Response::new(job.compile()?))
}
fn validate_paths(job: &Job, limits: &safety::Limits, mut last: Option<[f64; 2]>) -> Result<()> {
    for layer in &job.layers {
        if layer.speed > limits.speed || layer.power > limits.power {
            return Err("Operation exceeds the local machine limits".into());
        }
        for &pt in layer.lines.iter().flatten() {
            limits.check(last.unwrap_or(pt), pt, [job.width, job.height])?;
            last = Some(pt)
        }
    }
    Ok(())
}
#[tauri::command]
pub async fn run_job(
    app: tauri::AppHandle,
    job: Job,
    confirm: String,
    verify: safety::Verify,
) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        if confirm != "START ZING" {
            return Err("Confirm start on the ZING".into());
        }
        let g = app.state::<safety::Safety>();
        let limits = safety::verify(&g, &verify, true)?;
        let data = job.compile()?;
        if data.len() > 256000 {
            return Err("Live USB limit is 256 KB. Save an RD file for separate review.".into());
        }
        if verify.mode == "All checks"
            && !g
                .last_frame
                .lock()
                .map_err(err)?
                .as_ref()
                .is_some_and(|(t, p)| t.elapsed().as_secs() < 300 && p == &verify.profile)
        {
            return Err("Physical frame expired".into());
        }
        if g.monitoring.load(SeqCst) || g.active.swap(true, SeqCst) {
            return Err("Motion in progress".into());
        }
        let mut sending = false;
        let result = (|| {
            let link = app.state::<Link>();
            let mut lock = link.0.lock().map_err(err)?;
            let s = lock.as_mut().ok_or("Disconnected")?;
            let head = safety::read_head(s, [job.width, job.height], job.right, job.bottom)?;
            validate_paths(&job, &limits, Some(head))?;
            let mut offset = 0;
            while offset < data.len() {
                safety::ensure(&g, verify.epoch)?;
                let mut end = (offset + 256).min(data.len());
                while end < data.len() && super::decode(data[end]) < 128 {
                    end -= 1
                }
                if end <= offset {
                    return Err("Invalid frame boundary".into());
                }
                sending = true;
                s.port.write_all(&data[offset..end]).map_err(err)?;
                s.port.flush().map_err(err)?;
                offset = end;
            }
            safety::ensure(&g, verify.epoch)
        })();
        if result.is_ok() && safety::ensure(&g, verify.epoch).is_ok() {
            *g.heartbeat.lock().map_err(err)? = Some(std::time::Instant::now());
            *g.last_frame.lock().map_err(err)? = None;
            g.monitoring.store(true, SeqCst);
            safety::watchdog(app.clone(), verify.epoch);
        }
        if result.is_err() && sending {
            let _ = safety::stop_now(&app, "USB stream interrupted. Verify the machine. ");
        }
        g.active.store(false, SeqCst);
        result
    })
    .await
    .map_err(err)?
}
#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> Job {
        Job {
            width: 600.,
            height: 400.,
            right: true,
            bottom: false,
            layers: vec![Layer {
                speed: 10.,
                min: 0.,
                power: 1.,
                air: true,
                color: 0,
                lines: vec![vec![[5., 6.], [10., 10.]]],
            }],
        }
    }
    #[test]
    fn roundtrip() {
        let j = fixture();
        assert_eq!(j.point([20., 10.]), [580., 10.]);
        let raw = j
            .compile()
            .unwrap()
            .into_iter()
            .map(super::super::decode)
            .collect::<Vec<_>>();
        assert_eq!(raw.last(), Some(&0xd7));
        assert!(raw.windows(2).any(|v| v == [0xa8, 0]))
    }
    #[test]
    fn reject() {
        let mut j = fixture();
        j.layers[0].power = 101.;
        assert!(j.compile().is_err());
        j.layers[0].power = 1.;
        j.layers[0].lines[0][0][0] = -1.;
        assert!(j.compile().is_err())
    }
}
