use std::fs::{self, File};
use std::io::Write;
use std::path::Path;

use crate::filesystem::hashing::calculate_blake3_hash;
use crate::filesystem::kinds::{kind_of, type_category, walk_files, FileKind};
use crate::filesystem::text::{extract_text, strip_markup};
use crate::filesystem::metadata::is_supported_image;
use crate::filesystem::operations::{
    execute_file_operations, rollback_operation, validate_operation_paths, FileOperationAction,
};
use crate::organization::deduplication::detect_duplicates;
use crate::organization::naming::{generate_deterministic_filename, proposed_name};
use crate::storage::json_store::{read_json_file, write_json_atomic};
use crate::storage::repository::{FileAnalysis, IndexedFile};

#[test]
fn test_supported_image_extensions() {
    assert!(is_supported_image(Path::new("test.png")));
    assert!(is_supported_image(Path::new("test.jpg")));
    assert!(is_supported_image(Path::new("test.JPEG")));
    assert!(is_supported_image(Path::new("test.webp")));
    assert!(is_supported_image(Path::new("test.bmp")));
    assert!(!is_supported_image(Path::new("test.txt")));
    assert!(!is_supported_image(Path::new("test.exe")));
}

#[test]
fn test_blake3_hash_consistency() {
    let temp = std::env::temp_dir().join(format!("zorter_test_{}.bin", uuid::Uuid::new_v4()));
    {
        let mut f = File::create(&temp).unwrap();
        f.write_all(b"antigravity-local-first-ai-file-organizer").unwrap();
    }

    let hash1 = calculate_blake3_hash(&temp).unwrap();
    let hash2 = calculate_blake3_hash(&temp).unwrap();
    assert_eq!(hash1, hash2);
    assert!(!hash1.is_empty());

    let _ = fs::remove_file(&temp);
}

#[test]
fn test_deterministic_naming() {
    let egypt_analysis = FileAnalysis {
        file_id: "test_egypt".to_string(),
        description: "Ancient Egyptian pyramids in Giza under the desert sun".to_string(),
        subject: vec!["pyramids".to_string(), "egypt".to_string()],
        category: "Architecture".to_string(),
        subcategory: "Egypt".to_string(),
        tags: vec!["historical".to_string(), "ancient".to_string()],
        visual_style: "Photography".to_string(),
        environment: Some("desert".to_string()),
        lighting: Some("bright daylight".to_string()),
        colors: vec!["gold".to_string(), "sand".to_string()],
        orientation: Some("landscape".to_string()),
        suggested_filename: "egypt_pyramids.png".to_string(),
        model: "qwen".to_string(),
        analyzed_at: "2026-11-20T12:00:00Z".to_string(),
        kind: FileKind::Image,
    };

    let name = generate_deterministic_filename(&egypt_analysis, "png", "subject_scene");
    assert_eq!(name, "pyramids_egypt.png");

    let waterfall_analysis = FileAnalysis {
        file_id: "test_waterfall".to_string(),
        description: "A cascade waterfall flowing through a dense lush forest".to_string(),
        subject: vec!["waterfall".to_string()],
        category: "Nature".to_string(),
        subcategory: "Waterfalls".to_string(),
        tags: vec!["nature".to_string()],
        visual_style: "Photography".to_string(),
        environment: Some("forest".to_string()),
        lighting: Some("soft".to_string()),
        colors: vec!["green".to_string(), "white".to_string()],
        orientation: Some("portrait".to_string()),
        suggested_filename: "forest_waterfall.png".to_string(),
        model: "qwen".to_string(),
        analyzed_at: "2026-11-20T12:00:00Z".to_string(),
        kind: FileKind::Image,
    };

    let name2 = generate_deterministic_filename(&waterfall_analysis, "png", "subject_scene");
    assert_eq!(name2, "waterfall_forest.png");

    let kebab = generate_deterministic_filename(&waterfall_analysis, "png", "kebab-case");
    assert_eq!(kebab, "waterfall-forest.png");
}

#[test]
fn test_json_atomic_write_and_recovery() {
    let temp_dir = std::env::temp_dir().join(format!("zorter_store_{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&temp_dir).unwrap();
    let file_path = temp_dir.join("test_data.json");

    #[derive(serde::Serialize, serde::Deserialize, PartialEq, Debug)]
    struct TestData {
        message: String,
        count: u32,
    }

    let data = TestData {
        message: "Local-first persistence".to_string(),
        count: 42,
    };

    write_json_atomic(&file_path, &data).unwrap();
    assert!(file_path.exists());

    let loaded: TestData = read_json_file(&file_path).unwrap();
    assert_eq!(loaded, data);

    // Verify backup exists on second write
    let updated = TestData {
        message: "Updated persistence".to_string(),
        count: 43,
    };
    write_json_atomic(&file_path, &updated).unwrap();
    let bak_path = file_path.with_extension("json.bak");
    assert!(bak_path.exists());

    let _ = fs::remove_dir_all(&temp_dir);
}

#[test]
fn test_operation_execution_and_rollback() {
    let temp_dir = std::env::temp_dir().join(format!("zorter_ops_{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&temp_dir).unwrap();

    let src_path = temp_dir.join("original.png");
    let dst_path = temp_dir.join("organized").join("cyberpunk_city.png");

    File::create(&src_path).unwrap().write_all(b"fake image data").unwrap();
    assert!(src_path.exists());

    let action = FileOperationAction {
        file_id: "file_1".to_string(),
        source_path: src_path.to_string_lossy().to_string(),
        destination_path: dst_path.to_string_lossy().to_string(),
        action_type: "rename_and_move".to_string(),
    };

    // 1. Validate
    let validation = validate_operation_paths(std::slice::from_ref(&action), &[]);
    assert!(validation.valid);

    // 2. Execute
    let journal_entry = execute_file_operations(std::slice::from_ref(&action)).unwrap();
    assert!(!src_path.exists());
    assert!(dst_path.exists());

    // 3. Rollback
    let rollback_entry = rollback_operation(&journal_entry).unwrap();
    assert!(src_path.exists());
    assert!(!dst_path.exists());
    assert_eq!(rollback_entry.status, "rolled_back");

    let _ = fs::remove_dir_all(&temp_dir);
}

#[test]
fn test_deduplication_detection() {
    let files = vec![
        IndexedFile {
            id: "1".to_string(),
            original_name: "a.png".to_string(),
            current_name: "a.png".to_string(),
            original_path: "/a.png".to_string(),
            current_path: "/a.png".to_string(),
            file_type: "image/png".to_string(),
            size: 1000,
            modified_ms: 100,
            hash: "hash_abc".to_string(),
            thumbnail_url: None,
            indexed: true,
        },
        IndexedFile {
            id: "2".to_string(),
            original_name: "b.png".to_string(),
            current_name: "b.png".to_string(),
            original_path: "/b.png".to_string(),
            current_path: "/b.png".to_string(),
            file_type: "image/png".to_string(),
            size: 1000,
            modified_ms: 200,
            hash: "hash_abc".to_string(),
            thumbnail_url: None,
            indexed: true,
        },
        IndexedFile {
            id: "3".to_string(),
            original_name: "c.png".to_string(),
            current_name: "c.png".to_string(),
            original_path: "/c.png".to_string(),
            current_path: "/c.png".to_string(),
            file_type: "image/png".to_string(),
            size: 500,
            modified_ms: 300,
            hash: "hash_unique".to_string(),
            thumbnail_url: None,
            indexed: true,
        },
    ];

    let dups = detect_duplicates(&files);
    assert_eq!(dups.len(), 1);
    assert_eq!(dups[0].files.len(), 2);
    assert_eq!(dups[0].wasted_bytes, 1000);
}

#[test]
fn test_undoable_operation_skips_already_undone() {
    use crate::filesystem::operations::{find_undoable_operation, OperationJournalEntry};
    let entry = |id: &str, kind: &str, status: &str| OperationJournalEntry {
        id: id.into(),
        timestamp: String::new(),
        operation_type: kind.into(),
        status: status.into(),
        actions: vec![FileOperationAction {
            file_id: "f".into(),
            source_path: "a".into(),
            destination_path: "b".into(),
            action_type: "rename".into(),
        }],
    };
    let a = entry("a", "batch_organize", "completed");
    let b = entry("b", "batch_organize", "completed");
    let undo_b = entry("u", "rollback:b", "rolled_back");
    assert_eq!(find_undoable_operation(&[a.clone(), b.clone()]).unwrap().id, "b");
    assert_eq!(find_undoable_operation(&[a.clone(), b, undo_b]).unwrap().id, "a");
    let undo_a = entry("v", "rollback:a", "rolled_back");
    assert!(find_undoable_operation(&[a, undo_a]).is_none());
}

#[test]
fn test_changes_route_unanalyzed_to_needs_review_and_cleanup_folders() {
    use crate::filesystem::operations::remove_empty_folders;
    use crate::organization::changes::{build_changes, folder_counts, NEEDS_REVIEW};
    use crate::organization::folder_planner::PlanItemPreview;
    use crate::storage::repository::Repository;

    let root = std::env::temp_dir().join(format!("zorter_plan_{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(root.join(NEEDS_REVIEW)).unwrap();
    // An existing file forces a collision-safe name for the unanalyzed one.
    File::create(root.join(NEEDS_REVIEW).join("x.png")).unwrap();
    let repo = Repository::new(Some(root.join(".data"))).unwrap();

    let item = |name: &str, dest: &str, analyzed: bool| PlanItemPreview {
        file_id: name.into(),
        original_name: name.into(),
        original_path: root.join(name).display().to_string(),
        proposed_name: name.into(),
        proposed_destination_path: dest.into(),
        category: String::new(),
        subcategory: String::new(),
        action_type: "rename_and_move".into(),
        thumbnail_url: None,
        included: true,
        is_analyzed: analyzed,
    };
    let ready_dest = root.join("Art").join("Sci-Fi").join("city.png").display().to_string();
    let items = vec![
        item("a.png", &ready_dest, true),
        item("x.png", "", false),
        item("same.png", &root.join("same.png").display().to_string(), true),
    ];
    let (changes, unchanged) = build_changes(&root, &items, &repo, true);
    assert_eq!(unchanged, 1);
    assert_eq!(changes.len(), 2);
    assert!(!changes[0].uncertain && changes[0].folder == "Art/Sci-Fi");
    assert!(changes[1].uncertain && changes[1].folder == NEEDS_REVIEW);
    assert_eq!(changes[1].proposed_name, "x_001.png");
    let folders = folder_counts(&changes);
    assert_eq!(folders.last().unwrap().name, NEEDS_REVIEW);

    // Folder cleanup removes only empty folders created by the move.
    let art = root.join("Art").join("Sci-Fi");
    fs::create_dir_all(&art).unwrap();
    let entry = crate::filesystem::operations::OperationJournalEntry {
        id: "1".into(),
        timestamp: String::new(),
        operation_type: "rollback:0".into(),
        status: "rolled_back".into(),
        actions: vec![FileOperationAction {
            file_id: "a".into(),
            source_path: root.join("a.png").display().to_string(),
            destination_path: art.join("city.png").display().to_string(),
            action_type: "rename_and_move".into(),
        }],
    };
    remove_empty_folders(&entry);
    assert!(!root.join("Art").exists());
    assert!(root.join(NEEDS_REVIEW).exists(), "non-empty folder must survive");
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn test_planner_layout_and_naming_options() {
    use crate::organization::folder_planner::create_organization_plan;
    use std::path::PathBuf;

    let root = std::env::temp_dir().join(format!("zorter_opts_{}", uuid::Uuid::new_v4()));
    let sub = root.join("Holiday");
    let file = IndexedFile {
        id: "f1".into(),
        original_name: "IMG_0042.jpg".into(),
        current_name: "IMG_0042.jpg".into(),
        original_path: sub.join("IMG_0042.jpg").display().to_string(),
        current_path: sub.join("IMG_0042.jpg").display().to_string(),
        file_type: "image/jpeg".into(),
        size: 1,
        modified_ms: 1,
        hash: "h".into(),
        thumbnail_url: None,
        indexed: true,
    };
    let analysis = FileAnalysis {
        file_id: "f1".into(),
        description: "Misty forest at sunrise".into(),
        subject: vec!["forest".into(), "sunrise".into()],
        category: "Nature".into(),
        subcategory: "Forest".into(),
        tags: vec!["misty".into()],
        visual_style: "Photography".into(),
        environment: None,
        lighting: None,
        colors: vec![],
        orientation: None,
        suggested_filename: "forest_sunrise.jpg".into(),
        model: "m".into(),
        analyzed_at: "2026-11-20T12:00:00Z".into(),
        kind: FileKind::Image,
    };
    let dest = |layout: &str, naming: &str| -> PathBuf {
        let plan = create_organization_plan(&root, std::slice::from_ref(&file), std::slice::from_ref(&analysis), naming, layout);
        PathBuf::from(&plan.items[0].proposed_destination_path)
    };

    // Rename only: stays in its own folder, no new directories.
    let p = dest("in_place", "subject_scene");
    assert_eq!(p.parent().unwrap(), sub.as_path());
    assert_ne!(p.file_name().unwrap(), "IMG_0042.jpg");

    // Sort only: original name kept.
    let p = dest("by_category", "original");
    assert_eq!(p, root.join("Nature").join("Forest").join("IMG_0042.jpg"));

    // One folder level.
    assert_eq!(dest("category", "original").parent().unwrap(), root.join("Nature").as_path());

    // Keep folders + keep names = nothing to do.
    assert_eq!(dest("in_place", "original"), sub.join("IMG_0042.jpg"));
}

#[test]
fn test_unanalyzed_files_can_be_left_alone() {
    use crate::organization::changes::build_changes;
    use crate::organization::folder_planner::PlanItemPreview;
    use crate::storage::repository::Repository;

    let root = std::env::temp_dir().join(format!("zorter_leave_{}", uuid::Uuid::new_v4()));
    let repo = Repository::new(Some(root.join(".data"))).unwrap();
    let items = vec![PlanItemPreview {
        file_id: "x".into(),
        original_name: "x.png".into(),
        original_path: root.join("x.png").display().to_string(),
        proposed_name: "x.png".into(),
        proposed_destination_path: String::new(),
        category: String::new(),
        subcategory: String::new(),
        action_type: "rename".into(),
        thumbnail_url: None,
        included: true,
        is_analyzed: false,
    }];
    assert_eq!(build_changes(&root, &items, &repo, true).0.len(), 1);
    assert!(build_changes(&root, &items, &repo, false).0.is_empty());
    fs::remove_dir_all(&root).unwrap();
}

fn sample_file(name: &str) -> IndexedFile {
    IndexedFile {
        id: format!("id_{name}"),
        original_name: name.into(),
        current_name: name.into(),
        original_path: format!("C:/in/{name}"),
        current_path: format!("C:/in/{name}"),
        file_type: "application/octet-stream".into(),
        size: 2048,
        modified_ms: 0,
        hash: "h".into(),
        thumbnail_url: None,
        indexed: true,
    }
}

fn sample_analysis(kind: FileKind, suggested: &str) -> FileAnalysis {
    FileAnalysis {
        file_id: "x".into(),
        description: String::new(),
        subject: vec!["Quarterly revenue and expense overview".into()],
        category: "Finance".into(),
        subcategory: "Invoices".into(),
        tags: vec![],
        visual_style: "Invoice".into(),
        environment: None,
        lighting: None,
        colors: vec![],
        orientation: None,
        suggested_filename: suggested.into(),
        model: "m".into(),
        analyzed_at: String::new(),
        kind,
    }
}

#[test]
fn test_file_kinds_and_type_categories() {
    assert_eq!(kind_of(Path::new("a.PNG")), FileKind::Image);
    assert_eq!(kind_of(Path::new("a.gif")), FileKind::Image);
    assert_eq!(kind_of(Path::new("report.pdf")), FileKind::Document);
    assert_eq!(kind_of(Path::new("main.rs")), FileKind::Document);
    assert_eq!(kind_of(Path::new("setup.exe")), FileKind::Other);
    assert_eq!(kind_of(Path::new("Makefile")), FileKind::Other);
    assert_eq!(type_category(Path::new("setup.exe")), ("Installers", "Windows".to_string()));
    assert_eq!(type_category(Path::new("backup.7z")), ("Archives", "7Z".to_string()));
    assert_eq!(type_category(Path::new("song.flac")), ("Audio", "FLAC".to_string()));
    assert_eq!(type_category(Path::new("LICENSE")), ("Other Files", "No Extension".to_string()));
}

#[test]
fn test_walk_skips_system_and_hidden_entries() {
    let dir = std::env::temp_dir().join(format!("zorter_walk_{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(dir.join(".git")).unwrap();
    fs::create_dir_all(dir.join("$RECYCLE.BIN")).unwrap();
    for f in ["keep.txt", "desktop.ini", "~$draft.docx", ".git/config", "$RECYCLE.BIN/x.txt"] {
        File::create(dir.join(f)).unwrap();
    }
    let found: Vec<String> = walk_files(&dir).map(|p| p.file_name().unwrap().to_string_lossy().to_string()).collect();
    assert_eq!(found, vec!["keep.txt".to_string()]);
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn test_text_extraction() {
    assert_eq!(
        strip_markup("<html><style>p{}</style><p>Hello &amp; welcome</p><p>Line&#33;</p></html>").trim(),
        "Hello & welcome\n\nLine!"
    );
    // Multi-byte text right after an '&' must not split a character.
    assert!(strip_markup("a & ünïcödé ąę;").contains("ünïcödé"));

    let dir = std::env::temp_dir().join(format!("zorter_text_{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let txt = dir.join("notes.md");
    fs::write(&txt, "# Groceries\n\n\n- milk   and eggs\n").unwrap();
    assert_eq!(extract_text(&txt).unwrap(), "# Groceries\n\n- milk and eggs");
    let bin = dir.join("data.txt");
    fs::write(&bin, [0u8; 64]).unwrap();
    assert!(extract_text(&bin).is_err());
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn test_names_for_documents_and_other_files() {
    let doc = sample_analysis(FileKind::Document, "invoice_acme_march_2024");
    assert_eq!(proposed_name(&doc, &sample_file("scan0001.pdf"), "subject_scene"), "invoice_acme_march_2024.pdf");
    assert_eq!(proposed_name(&doc, &sample_file("scan0001.pdf"), "kebab-case"), "invoice-acme-march-2024.pdf");
    assert_eq!(proposed_name(&doc, &sample_file("scan0001.pdf"), "original"), "scan0001.pdf");
    // Files without an extension don't get a trailing dot.
    assert_eq!(proposed_name(&doc, &sample_file("README"), "subject_scene"), "invoice_acme_march_2024");
    // Punctuation from model answers never reaches the file name.
    let messy = sample_analysis(FileKind::Document, "Q3 report, (final). v2");
    assert_eq!(proposed_name(&messy, &sample_file("a.docx"), "subject_scene"), "q3_report_final_v2.docx");
    // Type-sorted files always keep their name.
    let other = sample_analysis(FileKind::Other, "setup");
    assert_eq!(proposed_name(&other, &sample_file("VSCodeSetup-x64.exe"), "detailed"), "VSCodeSetup-x64.exe");
}

#[test]
fn test_old_analyses_load_as_images() {
    let json = r#"{"file_id":"a","description":"d","subject":[],"category":"c","subcategory":"s","tags":[],
        "visual_style":"v","environment":null,"lighting":null,"colors":[],"orientation":null,
        "suggested_filename":"x","model":"m","analyzed_at":"t"}"#;
    let a: FileAnalysis = serde_json::from_str(json).unwrap();
    assert_eq!(a.kind, FileKind::Image);
}

#[test]
fn test_docx_text_extraction() {
    let dir = std::env::temp_dir().join(format!("zorter_docx_{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("letter.docx");
    let mut zip = zip::ZipWriter::new(File::create(&path).unwrap());
    zip.start_file("word/document.xml", zip::write::SimpleFileOptions::default()).unwrap();
    zip.write_all(br#"<w:document><w:body><w:p><w:r><w:t>Dear Sam,</w:t></w:r></w:p><w:p><w:r><w:t>Your order #42 has shipped.</w:t></w:r></w:p></w:body></w:document>"#).unwrap();
    zip.finish().unwrap();
    assert_eq!(extract_text(&path).unwrap(), "Dear Sam,\n\nYour order #42 has shipped.");
    fs::remove_dir_all(&dir).unwrap();
}

/// End-to-end against a local Ollama: `cargo test live_analyzer -- --ignored --nocapture`
#[test]
#[ignore]
fn live_analyzer() {
    use crate::ai::analyzer::{Analyzer, Models};
    let ollama = std::sync::Arc::new(crate::ai::ollama::OllamaClient::new("http://127.0.0.1:11434"));
    let analyzer = Analyzer::new(ollama.clone(), ollama);
    let models = Models { vision: "minicpm-v4.6:latest".into(), document: "ministral-3:3b".into() };
    let dir = std::env::temp_dir().join(format!("zorter_live_{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("doc1.txt"), "INVOICE #2024-117\nAcme Hosting Ltd.\nBilled to: Sam Lee\nDate: 12 March 2024\nVPS plan (3 months) ..... $45.00\nTotal due: $45.00").unwrap();
    fs::write(dir.join("setup.exe"), b"MZ fake").unwrap();
    // Transparent PNG: also checks alpha is flattened before JPEG encoding.
    image::RgbaImage::from_fn(640, 400, |x, y| {
        if y > 250 + (x as i32 - 320).unsigned_abs() / 2 { image::Rgba([40, 110, 60, 255]) } else { image::Rgba([20, 30, 80, 120]) }
    })
    .save(dir.join("IMG_1.png"))
    .unwrap();
    for name in ["doc1.txt", "setup.exe", "IMG_1.png"] {
        let mut f = sample_file(name);
        f.current_path = dir.join(name).to_string_lossy().to_string();
        let t = std::time::Instant::now();
        let a = analyzer.analyze(&f, Analyzer::prepare(&f).unwrap(), &models).unwrap();
        println!("{name} [{:?}] {}ms -> {} | {} / {} | {}", a.kind, t.elapsed().as_millis(), proposed_name(&a, &f, "subject_scene"), a.category, a.subcategory, a.description);
    }
    fs::remove_dir_all(&dir).unwrap();
}

/// Read-only scan of a real drive: `cargo test --release live_space_scan -- --ignored --nocapture`
/// (set ZORTER_SCAN_ROOT to pick the folder; default C:\).
#[test]
#[ignore]
fn live_space_scan() {
    use crate::space::scan::{scan, ScanProgress};
    let root = std::env::var("ZORTER_SCAN_ROOT").unwrap_or_else(|_| "C:\\".into());
    let cancel = std::sync::atomic::AtomicBool::new(false);
    let s = scan(Path::new(&root), &cancel, &ScanProgress::default()).unwrap();
    let gb = |b: u64| b as f64 / 1e9;
    println!("{root}: {:.1} GB in {} files / {} folders, {} ms, {} denied, cloud-only {:.1} GB",
        gb(s.tree.size), s.tree.files, s.tree.dirs, s.elapsed_ms, s.denied_dirs, gb(s.cloud_bytes));
    fn big(n: &crate::space::scan::DirNode, path: String, depth: usize, gb: &dyn Fn(u64) -> f64) {
        for c in n.children.iter().filter(|c| c.size > 4_000_000_000) {
            let p = format!("{path}\\{}", c.name);
            if depth < 5 { big(c, p.clone(), depth + 1, gb); }
            if depth >= 2 { println!("  {:>7.1} GB  {}  (own files {:.1} GB)", gb(c.size), p, gb(c.own_size)); }
        }
    }
    big(&s.tree, root.trim_end_matches('\\').to_string(), 0, &gb);
    for g in &s.groups {
        println!("  [{}] {:.1} GB", g.group, gb(g.bytes));
    }
    for i in crate::space::insights::insights(&s) {
        let locked = i.items.iter().filter(|x| x.locked.is_some()).count();
        println!("* {:?} {:.2} GB {} ({} items, {} locked) e.g. {}", i.safety, gb(i.bytes), i.title, i.items.len(), locked,
            i.items.first().map(|x| x.path.as_str()).unwrap_or(""));
    }
    let t = std::time::Instant::now();
    let done = std::sync::atomic::AtomicUsize::new(0);
    let (n, sets) = crate::space::duplicates::find_duplicates(&s.dup_candidates, &cancel, &done);
    for d in sets.iter().take(6) {
        println!("  dup {:.0} MB x{}: {}", d.size as f64 / 1e6, d.paths.len(), d.paths.join("  |  "));
    }
    println!("duplicates: {} candidates, {} sets, {:.2} GB wasted, {} ms", n, sets.len(),
        gb(sets.iter().map(|d| d.wasted).sum()), t.elapsed().as_millis());
}
