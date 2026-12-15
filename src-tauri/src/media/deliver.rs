//! Moving a finished file out of its job folder: onto the board, or, when the board is gone, to the
//! Inbox. A file already there is never written over.

use super::Problem;
use super::info::file_stem;
use crate::ingest::{board_dir, place};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Where {
    Board,
    /// The iCloud Inbox, which every board shows.
    Inbox,
    /// Without iCloud Drive there is no Inbox.
    Downloads,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Delivered {
    pub to: Where,
    pub file: String,
    pub bytes: u64,
}

/// `path` as `<title>.<ext>`, or with a number. `md` goes beside it when it lands outside a board,
/// so its source is kept; on a board the app writes the card's own.
pub fn deliver(root: &Path, board: &str, path: &Path, ext: &str, title: &str, md: &str, inbox: Option<PathBuf>, downloads: Option<PathBuf>) -> Result<Delivered, Problem> {
    let wanted = format!("{}.{ext}", file_stem(title));
    let copy = |tmp: &Path| fs::copy(path, tmp).map(|_| ()).map_err(|e| e.to_string());
    // A board renamed or thrown away is not made again.
    let (to, dir) = match board_dir(root, board) {
        Ok(dir) => (Where::Board, dir),
        Err(_) => match (inbox, downloads) {
            (Some(d), _) => (Where::Inbox, d),
            (None, Some(d)) => (Where::Downloads, d),
            (None, None) => return Err(Problem::Failed { what: "the board is gone".into() }),
        },
    };
    let file = place(&dir, &wanted, copy).map_err(|what| Problem::Failed { what })?;
    if to != Where::Board && !md.is_empty() {
        // Never over a note that is there: `place` kept `<file>.md` free.
        let _ = fs::OpenOptions::new().write(true).create_new(true).open(dir.join(format!("{file}.md"))).and_then(|mut f| std::io::Write::write_all(&mut f, md.as_bytes()));
    }
    let bytes = fs::metadata(dir.join(&file)).map_err(Problem::failed)?.len();
    Ok(Delivered { to, file, bytes })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("tastenote-deliver-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    fn made(dir: &Path, bytes: &[u8]) -> PathBuf {
        let p = dir.join("media.mp4");
        fs::write(&p, bytes).unwrap();
        p
    }

    #[test]
    fn twice_gives_two_files_and_nothing_on_the_board_changes() {
        let root = temp("twice");
        let job = temp("twice-job");
        fs::create_dir_all(root.join("B")).unwrap();
        fs::write(root.join("B/겨울 엽서.mp4"), b"mine").unwrap();
        fs::write(root.join("B/겨울 엽서 3.mp4.md"), b"my note").unwrap();
        // The title comes decomposed.
        let title = "\u{1100}\u{1167}\u{110B}\u{116E}\u{11AF} 엽서";
        let a = deliver(&root, "B", &made(&job, b"first"), "mp4", title, "md", None, None).unwrap();
        let b = deliver(&root, "B", &made(&job, b"second"), "mp4", title, "md", None, None).unwrap();
        assert_eq!((a.to, a.file.as_str(), a.bytes), (Where::Board, "겨울 엽서 2.mp4", 5));
        assert_eq!(b.file, "겨울 엽서 4.mp4");
        assert_eq!(fs::read(root.join("B/겨울 엽서.mp4")).unwrap(), b"mine");
        assert_eq!(fs::read(root.join("B/겨울 엽서 3.mp4.md")).unwrap(), b"my note");
        // On a board the app writes the md itself.
        assert!(!root.join("B/겨울 엽서 2.mp4.md").exists());
    }

    #[test]
    fn a_board_that_is_gone_is_not_made_again() {
        let root = temp("gone");
        let (job, inbox, downloads) = (temp("gone-job"), temp("gone-inbox"), temp("gone-dl"));
        let got = deliver(&root, "Old", &made(&job, b"x"), "m4a", "../talk", "---\nsource: \"u\"\n---\n", Some(inbox.clone()), Some(downloads.clone())).unwrap();
        assert_eq!((got.to, got.file.as_str()), (Where::Inbox, "talk.m4a"));
        assert_eq!(fs::read_to_string(inbox.join("talk.m4a.md")).unwrap(), "---\nsource: \"u\"\n---\n");
        let got = deliver(&root, "Old", &made(&job, b"x"), "m4a", "talk", "", None, Some(downloads.clone())).unwrap();
        assert_eq!(got.to, Where::Downloads);
        assert!(downloads.join("talk.m4a").exists() && !downloads.join("talk.m4a.md").exists());
        assert!(deliver(&root, "Old", &made(&job, b"x"), "m4a", "talk", "", None, None).is_err());
        // A name that is a path leads nowhere else.
        assert_eq!(deliver(&root, "../x", &made(&job, b"x"), "m4a", "t", "", Some(inbox), None).unwrap().to, Where::Inbox);
        assert!(!root.join("Old").exists() && !root.parent().unwrap().join("x").exists());
    }
}
