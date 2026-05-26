{-# LANGUAGE PackageImports, CPP, TypeApplications, DataKinds, LambdaCase, ViewPatterns, OverloadedStrings #-}


module Main where

import GHC
import GHC.Maybe
import "ghc" GHC.Parser
import "ghc" GHC.Utils.Outputable
import Data.Generics (gshow)
import GHC.Paths

import "ghc" GHC.Driver.Session -- ( defaultFatalMessager, defaultFlushOut )
import Control.Monad.IO.Class
import "ghc" GHC.Driver.Phases (Phase(Cpp))
import "ghc" GHC.Types.SourceFile (HscSource(HsSrcFile))
import "ghc" GHC.Unit.Module
import "ghc" GHC.Plugins ( occNameString, HasOccName(occName) )
import Data.String (String)
import Data.List (intercalate, isPrefixOf, isInfixOf)
import Control.Monad (when)
import Data.Maybe (mapMaybe)
import Data.List.Split (splitOn)
import "ghc" GHC.Types.SourceText
import Data.Void
import GHC.Runtime.Eval (Term(ty))
import "ghc" GHC.Data.FastString (unpackFS)
import Data.Bool (Bool)
import "ghc" GHC.Data.Bag (bagToList, Bag)
import "ghc" GHC.Hs.Binds
import Data.Ratio ((%))

import System.IO
import System.Environment ( getArgs, getExecutablePath )
import System.FilePath (takeBaseName, takeDirectory)
import System.Directory (doesFileExist)



-- import HsToLean.TranslateHaskell (translateToLean)   -- file missing
-- import HsToLean.SimpleAST (generateSimpleAST)        -- file missing
import HsToLean.ProcessFile (getIntermediateAST, generateIntermediateAST, showIntermediateAST)
import HsToLean.ASTToLean (astListToLean, astToLean, findASTPairs)
-- import HsToLean.ASTToHaskell (astListToHaskell, astToHaskell)  -- file missing
-- import HsToLean.ASTToCoq (astListToCoq, astToCoq)              -- file missing

-- import StructureAst (structAst)                       -- file missing
-- import HaskellToHaskell (translateHaskellToHaskell)   -- file missing




-- ---------------------------------------------------------------------------
-- Theorem annotation extraction from {- @theorem name : lean_statement -}

data TheoremAnnotation = TheoremAnnotation
  { thm_name      :: String
  , thm_statement :: String
  } deriving (Show)

-- | Parse all {- @theorem <name> : <lean_statement> -} block comments from
--   raw Haskell source.  The statement is the verbatim Lean proposition;
--   multi-line statements are normalised to a single line.
parseBlockCommentTheorems :: String -> [TheoremAnnotation]
parseBlockCommentTheorems src =
    mapMaybe extractTheorem (drop 1 (splitOn "{-" src))
  where
    -- Each chunk arrives *after* a "{-"; we grab up to the matching "-}"
    extractTheorem :: String -> Maybe TheoremAnnotation
    extractTheorem chunk =
        let inside  = case splitOn "-}" chunk of { (x:_) -> x ; [] -> chunk }
            trimmed = dropWhile (\c -> c == ' ' || c == '\n') inside
        in if "@theorem " `isPrefixOf` trimmed
               then parseTheoremContent (drop (length ("@theorem " :: String)) trimmed)
               else Nothing

    -- "name : lean_statement" (possibly spanning lines)
    parseTheoremContent :: String -> Maybe TheoremAnnotation
    parseTheoremContent content =
        let normalised = map (\c -> if c == '\n' then ' ' else c) content
            (namePart, rest) = break (== ':') normalised
            name  = trimStr namePart
            stmt  = trimStr (drop 1 rest)    -- drop the leading ':'
        in if null rest
               then Nothing           -- no ':' found → malformed
               else Just (TheoremAnnotation name stmt)

-- | Render a theorem annotation as a Lean theorem stub proved by `blaster`.
theoremAnnotationToLean :: TheoremAnnotation -> String
theoremAnnotationToLean (TheoremAnnotation name stmt) =
    "theorem " ++ name ++ " : " ++ stmt ++ " := by\n  blaster (timeout: 10)"

trimStr :: String -> String
trimStr = reverse . dropWhile (== ' ') . reverse . dropWhile (== ' ')

-- | Ensure a [[lean_lib]] entry for ModName appears in LeanOutputs/lakefile.toml.
--   If the entry is already present this is a no-op; otherwise it is appended.
updateLakefile :: String -> IO ()
updateLakefile modName = do
    let lakefilePath = "LeanOutputs/lakefile.toml"
    exists <- doesFileExist lakefilePath
    when exists $ do
        content <- readFile lakefilePath
        let marker = "name = \"" ++ modName ++ "\""
        -- Force full evaluation before deciding to append (closes the lazy handle)
        when (length content `seq` not (marker `isInfixOf` content)) $
            appendFile lakefilePath ("\n[[lean_lib]]\nname = \"" ++ modName ++ "\"\n")

-- ---------------------------------------------------------------------------

prettyPrint :: String -> String
prettyPrint = unlines . snd . foldl processChar (0, []) where
    processChar (indent, lines) char
        | char == '{' = (indent + 1, lines ++ [replicate indent ' ' ++ [char]])
        | char == '}' = (indent - 1, lines ++ [replicate (indent - 1) ' ' ++ [char]])
        | otherwise = if null lines
                      then (indent, [[char]])
                      else (indent, init lines ++ [last lines ++ [char]])



main :: IO ()
main = do

  args <- getArgs

  let defaultTargetFile = "examples/HeapSort.hs"     

  let userTargetFile = if not (null args) && (length args) == 1 then head args else defaultTargetFile
  fileExists <- doesFileExist userTargetFile

  if fileExists
    then liftIO $ putStrLn "Translating file..."
    else liftIO $ putStrLn "Invalid file or file path. Translating default file: examples/HeapSort.hs"

  -- Extract {- @theorem ... -} annotations from the raw source before GHC
  -- parses it (GHC discards comments from its AST).
  let targetFile = if fileExists then userTargetFile else defaultTargetFile
  rawSrc  <- readFile targetFile
  let theorems = parseBlockCommentTheorems rawSrc
      


  defaultErrorHandler defaultFatalMessager defaultFlushOut $ do
    runGhc (Just libdir) $ do
      dflags <- getSessionDynFlags
      setSessionDynFlags dflags
      target <- guessTarget (if fileExists then userTargetFile else defaultTargetFile) Nothing (Just (Cpp HsSrcFile))
      setTargets [target]
      load LoadAllTargets
      let moduleName = takeBaseName (if fileExists then userTargetFile else defaultTargetFile)
      modSum <- getModSummary $ mkModuleName moduleName
      parsedModule <- GHC.parseModule modSum

      let astForLean = pm_parsed_source parsedModule      -- makes ParsedSource object, used for all translation modules
      

      ----
      liftIO $ generateIntermediateAST astForLean         -- generate intermediate AST and write to file (reference file)

      let interAST = findASTPairs (getIntermediateAST astForLean)   -- make (intermediate) AST object 
      
      liftIO $ putStrLn "\n\n"
      let leanModName = getModuleName $ hsmodName $ unLoc astForLean
      let fileName    = "LeanOutputs/" ++ leanModName ++ ".lean"
      let theoremStrs = map theoremAnnotationToLean theorems
      let blasterImport = if null theorems then "" else "import Blaster\n\n"
      let leanContent   = blasterImport ++ intercalate "\n\n" (astListToLean interAST ++ theoremStrs)
      liftIO $ writeFile fileName leanContent
      liftIO $ updateLakefile leanModName
      -----

      

getModuleName :: Maybe (LocatedA ModuleName) -> String
getModuleName Nothing = ""
getModuleName (Just (L _ moduleName)) = moduleNameString moduleName