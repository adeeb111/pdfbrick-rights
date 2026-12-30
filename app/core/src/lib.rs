//! What the Windows app does with the server and its data. Nothing here knows of a window, so all of it is tested alone.
//! The server is only ever used through its own commands (rights.mjs): no key or database is read or written here.

pub mod backups;
pub mod home;
pub mod keeper;
pub mod node;
pub mod putback;
pub mod win;

pub use home::Home;
pub use node::Server;

/// The address is written into every protected file, so the app never takes another one by itself.
pub const PORT: u16 = 8750;
