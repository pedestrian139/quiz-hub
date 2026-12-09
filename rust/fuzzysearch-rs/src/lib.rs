//! The browser build exports the resident index. The default build also exposes the
//! generated Rust Anything replay bindings for correctness verification.

pub mod js;
pub mod port;
pub mod utf16;

#[cfg(not(feature = "browser"))]
mod replay;
#[cfg(not(feature = "browser"))]
pub mod wire;
