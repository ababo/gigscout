use std::error::Error;
use std::fmt::{Display, Formatter, Result as FmtResult};

/// Formats `err` and its full `source()` chain as `top: cause: cause: …`.
pub struct ErrorChainDisplay<'a, E: Error + ?Sized>(pub &'a E);

impl<E: Error + ?Sized> Display for ErrorChainDisplay<'_, E> {
    fn fmt(&self, f: &mut Formatter<'_>) -> FmtResult {
        write!(f, "{}", self.0)?;
        let mut source = self.0.source();
        while let Some(cause) = source {
            write!(f, ": {cause}")?;
            source = cause.source();
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fmt::{Display, Formatter, Result};

    #[derive(Debug, thiserror::Error)]
    enum E {
        #[error("v")]
        V,
    }

    #[derive(Debug, thiserror::Error)]
    enum E2 {
        V2(#[from] E),
    }

    impl Display for E2 {
        fn fmt(&self, f: &mut Formatter<'_>) -> Result {
            write!(f, "v2")
        }
    }

    #[derive(Debug, thiserror::Error)]
    enum E3 {
        #[error("v3")]
        V3(#[source] E2),
    }

    #[test]
    fn error_chain_display() {
        let err = E3::V3(E2::V2(E::V));
        let chain = ErrorChainDisplay(&err);
        assert_eq!(format!("{err}"), "v3");
        assert_eq!(format!("{chain}"), "v3: v2: v");
    }
}
